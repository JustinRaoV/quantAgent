"""Guard against duplicate use of portfolio assets and cross-strategy state leaks."""

from decimal import Decimal as D

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError

from quantagent import jobs
from quantagent import rebalance as rb
from quantagent import strategy as s
from quantagent.db import Problem, rows, save_setting, setting, today
from quantagent.ledger import add_entry, instrument, journal
from quantagent.memory import recall
from quantagent.research import monthly_facts
from quantagent.types import Entry, Instrument
from tests.legacy_book import legacy_book

A = "a" * 32
B = "b" * 32
FUNDS = ["599901.SH", "599902.SH", "599903.SH", "599904.SH"]


def model(key=A, weight=60, cash=40, **changes):
    config = dict(
        id=key,
        name="策略 " + key[:3],
        channels=[s.Channel(account=1, cash_pct=cash, provider="cinda")],
        routes=[
            s.Route(bucket=k, symbol=f, account=1)
            for k, f in zip(["a", "b"], FUNDS[:2] if key == A else FUNDS[2:], strict=True)
        ],
        targets=[
            s.Target(key="a", label="组合 A", weight=weight),
            s.Target(key="b", label="组合 B", weight=100 - weight),
        ],
    )
    return s.Strategy(**(config | changes))


@pytest.fixture
def desk(db):
    with db.txn(write=True) as c:
        legacy_book(c)
        first = s.strategy(c)
        first.enabled = False
        s.configure(c, first)
        for symbol in FUNDS:
            instrument(c, Instrument(symbol=symbol, name="测试" + symbol, category="etf"))
        yield c


def check(c, key=A, quantities=(0, 0), cash=10000):
    return s.statement(
        c,
        s.Statement(
            strategy_id=key,
            account=1,
            day=today(),
            cash=cash,
            available_cash=cash,
            positions=[
                s.Balance(symbol=symbol, quantity=qty, available=qty, price="1")
                for symbol, qty in zip(FUNDS, quantities, strict=False)
            ],
        ),
    )


@given(st.integers(1, 9999), st.integers(1, 10**13))
def test_weighted_split_is_reproducible_and_preserves_every_cent(bps, cents):
    weight = D(bps) / 100
    targets = model(weight=weight).targets
    total = D(cents) / 100
    shares = rb.split(total, targets)
    assert sum(shares.values()) == total
    assert abs(shares["a"] - total * weight / 100) <= D(".005")
    assert shares == rb.split(total, targets)


def test_old_settings_and_old_frozen_plans_are_read_without_mutation(desk):
    c = desk
    cfg = setting(c, "strategy")
    for key in ("targets", "id", "version", "mode", "name", "band_pct", "archived"):
        cfg.pop(key)
    for ch in cfg["channels"]:
        ch.pop("cash_pct")
    save_setting(c, "strategy", cfg)
    record = {"plan": {"month": "2024-09", "revision": "abc"}, "closed": "past"}
    save_setting(c, "month:2024-09", record)
    assert rb.history(c) == [record]
    assert all(t.weight == 25 for t in s.strategy(c).targets)
    assert s.strategy(c).channels[0].cash_pct == 100
    assert setting(c, "strategy") == cfg
    assert not journal(c)


def test_independent_checks_reviews_memory_and_fills_share_one_statement(desk):
    c = desk
    first = s.configure(c, model(), creating=True)
    second = s.configure(c, model(B, weight=80, cash=60), creating=True)
    with pytest.raises(Problem, match="全部策略"):
        check(c)
    check(c, quantities=(0, 0, 0, 0), cash="10000.01")
    for _ in range(2):
        jobs.reconcile(c)
    one = rb.calculate(c, config=first)
    two = rb.calculate(c, config=second)
    assert (one["cash"], two["cash"]) == (4000, 6000)
    assert [o["quantity"] for o in one["orders"]] == [2400, 1600]
    assert [o["quantity"] for o in two["orders"]] == [4800, 1200]
    assert len(rows(c, "select * from alerts where resolved IS NULL and key like 'month:%'")) == 2
    with pytest.raises(Problem, match="变化"):
        rb.close_month(c, one["revision"], "错误", strategy_id=B)
    rb.close_month(c, one["revision"], "保留 A", remember=True, strategy_id=A)
    assert not rb.history(c, B)[0]["closed"]
    rb.close_month(c, two["revision"], "保留 B", remember=True, strategy_id=B)
    assert [n["content"] for n in recall(c, [], "调仓", strategy_id=B)] == ["保留 B"]
    assert "策略 b" in monthly_facts(c, B)[0]["text"]
    assert "四类资产" not in monthly_facts(c, B)[0]["text"]
    fill = Entry(
        day=today(), kind="buy", symbol=FUNDS[0], account=1, quantity=100, price=1, ref="F1"
    )
    entry_id, _ = add_entry(c, fill)
    rb.record_fill(c, one["month"], one["revision"], entry_id, fill, strategy_id=A)
    assert rb.history(c, A)[0]["entry_ids"] == [entry_id]
    assert "entry_ids" not in rb.history(c, B)[0]
    with pytest.raises(Problem, match="原清单"):
        rb.record_fill(c, two["month"], two["revision"], entry_id, fill, strategy_id=B)
    assert s.checked(c, second)[1]["status"] == "changed"


def test_overlapping_plans_pause_archive_and_quotes(desk):
    c = desk
    first = s.configure(c, model(update_quotes=True), creating=True)
    with pytest.raises(Problem, match="超过"):
        s.configure(c, model(B, cash=61), creating=True)
    with pytest.raises(Problem, match="重复启用"):
        s.configure(c, model(B, routes=first.routes), creating=True)
    second = s.configure(c, model(B, update_quotes=True), creating=True)
    jobs.reconcile(c)
    jobs.reconcile(c)
    runs = rows(c, "select slot, state from runs order by slot")
    assert len(runs) == 2 and all(r["state"] == "queued" for r in runs)
    stale = s.strategy(c, A)
    first.archived = True
    first.enabled = False
    s.configure(c, first)
    with pytest.raises(Problem, match="新版本"):
        s.configure(c, stale)
    jobs.reconcile(c)
    assert [r["state"] for r in rows(c, "select state from runs order by slot")] == [
        "cancelled",
        "queued",
    ]
    assert [r.symbol for r in s.statement_scope(s.strategies(c), B)[1]] == FUNDS[2:]
    assert len(rb.history(c, second.id)) == 1
    with pytest.raises(Problem, match="暂停"):
        rb.close_month(c, rb.calculate(c, config=first)["revision"], "", strategy_id=A)


def test_band_triggers_on_exact_threshold_and_buy_only_never_sells(desk):
    c = desk
    cfg = s.configure(c, model(cash=100, mode="band", band_pct=5), creating=True)
    check(c, quantities=(6500, 2500), cash=1000)
    plan = rb.calculate(c, config=cfg)
    assert [o["side"] for o in plan["orders"]] == ["sell", "buy"]
    cfg.band_pct = D("15.01")
    s.configure(c, cfg)
    assert not rb.calculate(c, config=cfg)["orders"]
    cfg.band_pct = D("15")
    s.configure(c, cfg)
    assert len(rb.calculate(c, config=cfg)["orders"]) == 2
    cfg.mode = "buy_only"
    s.configure(c, cfg)
    plan = rb.calculate(c, config=cfg)
    assert [(o["side"], o["quantity"]) for o in plan["orders"]] == [("buy", 1000)]
    assert plan["funds"][0]["remaining"] == 0


def test_weight_and_route_validation():
    with pytest.raises(ValidationError, match="100%"):
        model(targets=[s.Target(key="a", label="A", weight=45)])
    with pytest.raises(ValidationError, match="绑定"):
        model(routes=[s.Route(account=1, bucket="z", symbol=FUNDS[0])])
    with pytest.raises(ValidationError, match="积存金"):
        model(routes=[s.Route(account=1, bucket="a", symbol=s.GOLD)])


def test_four_exchange_traded_assets_gold_follows_etf_rules(desk):
    c = desk
    cfg = s.strategy(c)
    cfg.channels = cfg.channels[:1]
    cfg.targets[1] = s.Target(key="gold", label="黄金 ETF", weight=25)
    cfg.routes = [
        s.Route(account=1, bucket=t.key, symbol=f) for t, f in zip(cfg.targets, FUNDS, strict=True)
    ]
    cfg.enabled = cfg.update_quotes = True
    s.configure(c, cfg)
    check(c, key="main", quantities=(0, 0, 0, 0), cash=100000)
    plan = rb.calculate(c)
    assert len(plan["funds"]) == 1 and len(plan["orders"]) == 4
    assert all(o["unit"] == "份" and o["quantity"] == 25000 for o in plan["orders"])
    jobs.reconcile(c)
    run = jobs.read_run(c, c.execute("select id from runs").fetchone()[0])
    assert run["request"]["symbols"] == FUNDS
    for code in ("511010.SH", "501300.SH"):
        instrument(c, Instrument(symbol=code, name="测试", category="etf"))
        cfg.routes[2].symbol = code
        with pytest.raises(Problem, match="美"):
            s.configure(c, cfg)


def test_100k_trials_reserve_missing_product_and_price_each_lot():
    config = s.Strategy()
    items = [
        rb.TrialItem(key="nasdaq", symbol="513100.SH", price="2.210"),
        rb.TrialItem(key="gold", symbol="518880.SH", price="7.380"),
        rb.TrialItem(key="treasury"),
        rb.TrialItem(key="dividend", symbol="512890.SH", price="1.237"),
    ]
    trial = rb.LotTrial(strategy_id="main", version=0, capital="100000", items=items)
    out = rb.lots(config, trial)
    assert [row["quantity"] for row in out["rows"]] == [11300, 3300, 0, 20200]
    assert out["reserved"] == 25000
    assert out["gross"] + out["cash"] == 100000
    trial.items[2] = rb.TrialItem(key="treasury", symbol="511010.SH", price="140.799")
    with pytest.raises(Problem, match="与美国国债目标不符"):
        rb.lots(config, trial)
    config.targets[2] = s.Target(key="cgb", label="境内国债", weight=25)
    trial.items[2].key = "cgb"
    row = rb.lots(config, trial)["rows"][2]
    assert row["lot_cost"] == row["gross"] == D("14079.90")
    assert row["cash"] == D("10920.10")
    assert row["weight"] == D("14.0799")
    trial.min_fee = 5
    trial.fee_bps = D("1.25")
    assert rb.lots(config, trial)["fee"] == 20
    trial.items[2].price = D(250)
    row = rb.lots(config, trial)["rows"][2]
    assert row["quantity"] == row["fee"] == 0 and row["cash"] == 25000


@given(st.integers(1, 9999), st.integers(1, 10**12), st.integers(1, 1000000), st.integers(0, 1000))
def test_lot_budget_includes_minimum_commission_and_uses_maximum_affordable_quantity(
    bps, cents, mills, minimum
):
    cfg = model(weight=D(bps) / 100)
    price = D(mills) / 1000
    case = rb.LotTrial(
        strategy_id=cfg.id,
        version=0,
        capital=D(cents) / 100,
        min_fee=D(minimum) / 100,
        fee_bps=D("3.25"),
        items=[
            rb.TrialItem(key=t.key, symbol=FUNDS[i], price=price) for i, t in enumerate(cfg.targets)
        ],
    )
    result = rb.lots(cfg, case)
    assert result["cash"] + result["fee"] + result["gross"] == case.capital
    assert result["reserved"] == 0
    for row in result["rows"]:
        assert row["quantity"] % 100 == 0 and row["cash"] >= 0
        assert row["fee"] + row["gross"] + row["cash"] == row["target"]
        larger = row["gross"] + price * 100
        assert larger + rb.fee(case, larger, "CNY") > row["target"]


def test_cash_reserve_is_also_checked_across_concurrent_monthly_proposals(desk):
    c = desk
    first = s.configure(c, model(), creating=True)
    second = s.configure(c, model(B, cash=60), creating=True)
    save_setting(c, "policy", {"reserve": "2000"})
    check(c, quantities=(0, 0, 0, 0))
    assert rb.calculate(c, config=first)["projected_cash"] == 6000
    assert rb.calculate(c, config=second)["projected_cash"] == 4000
    for _ in range(2):
        jobs.reconcile(c)
    sql = "select body from alerts where key='risk:strategy_reserve' and resolved is null"
    notices = rows(c, sql)
    assert len(notices) == 1 and "¥0.00" in notices[0]["body"]
    second.enabled = False
    s.configure(c, second)
    jobs.reconcile(c)
    assert not rows(c, sql)


def test_monthly_clock_restart_year_boundary_and_long_shutdown(db, monkeypatch):
    from datetime import date

    from quantagent import worker
    from quantagent.model import LocalModel

    calendar = [date(2026, 12, 15)]
    monkeypatch.setattr(worker, "today", lambda: calendar[0])
    monkeypatch.setattr(jobs, "today", lambda: calendar[0])
    with db.txn(write=True) as c:
        legacy_book(c)
        main = s.strategy(c)
        main.enabled = False
        s.configure(c, main)
        for code in FUNDS:
            instrument(c, Instrument(symbol=code, name="测试" + code, category="etf"))
        s.configure(c, model(day_of_month=1, update_quotes=True), creating=True)
        s.configure(c, model(B, day_of_month=20, update_quotes=True), creating=True)

    def restart():
        return worker.Worker(db, LocalModel(enabled=False))

    clock = restart()

    def assert_periods(first, second):
        with db.txn() as c:
            for key, months in ((A, first), (B, second)):
                records = rb.history(c, key)
                assert [r["plan"]["month"] for r in records] == months
                assert all(
                    not r["plan"]["orders"] and r["plan"]["status"] == "waiting" for r in records
                )
            assert len(journal(c)) == 0
            slots = [r["slot"] for r in rows(c, "select slot from runs")]
            assert len(slots) == len(set(slots)) == len(first) + len(second)

    clock.tick()
    clock.tick()
    restart().tick()
    assert_periods(["2026-12"], [])
    calendar[0] = date(2026, 12, 21)
    clock.tick()
    restart().tick()
    assert_periods(["2026-12"], ["2026-12"])
    calendar[0] = date(2027, 1, 1)
    clock.tick()
    assert_periods(["2027-01", "2026-12"], ["2026-12"])
    calendar[0] = date(2027, 4, 21)
    restart().tick()
    restart().tick()
    assert_periods(["2027-04", "2027-01", "2026-12"], ["2027-04", "2026-12"])


def test_asset_threshold_only_acts_on_exactly_eligible_buckets(desk):
    cfg = s.configure(
        desk, model(cash=100, mode="band", band_pct=3, band_scope="asset"), creating=True
    )
    check(desk, quantities=(5800, 3700), cash=500)
    assert s.strategy(desk, A).band_scope == "asset"
    plan = rb.calculate(desk, config=cfg)
    assert plan["band_scope"] == "asset" and plan["band_pct"] == 3
    assert [(o["bucket"], o["quantity"]) for o in plan["orders"]] == [("b", 300)]
    assert plan["funds"][0]["remaining"] == 200
    assert "组合 B" in plan["reason"] and "组合 A" not in plan["reason"]
    cfg.band_pct = D("3.01")
    assert not rb.calculate(desk, config=cfg)["orders"]
    cfg.band_pct = D("3")
    cfg.band_scope = "all"
    assert "band_scope" not in cfg.model_dump()
    assert len(rb.calculate(desk, config=cfg)["orders"]) == 2
    assert not s.within_asset_band(D(0), D("10"), D("10000"), D("3"))
    assert s.within_asset_band(D("5800.01"), D("6100"), D(10000), D(3))
    with pytest.raises(ValidationError, match="仅阈值"):
        model(mode="buy_only", band_scope="asset")
