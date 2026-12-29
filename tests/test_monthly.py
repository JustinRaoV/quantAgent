from datetime import timedelta
from decimal import Decimal as D

import pytest
from hypothesis import given
from hypothesis import strategies as st
from pydantic import ValidationError

from quantagent import jobs
from quantagent import rebalance as rb
from quantagent import strategy as s
from quantagent.analytics import portfolio
from quantagent.db import Problem, today
from quantagent.ledger import account, add_entry, instrument, journal, mark
from quantagent.statement_reader import parse
from quantagent.types import Account, Entry, Instrument, Price
from tests.legacy_book import legacy_book

DAY = today()
LABELS = {"TEST-N": "nasdaq", "TEST-T": "treasury", "TEST-D": "dividend"}


@pytest.fixture
def work(db):
    with db.txn(write=True) as c:
        legacy_book(c)
        cfg = s.strategy(c)
        cfg.routes[0].lot = D(".01")
        for symbol, bucket in LABELS.items():
            instrument(c, Instrument(symbol=symbol, name=bucket, category="etf"))
            cfg.routes.append(s.Route(bucket=bucket, symbol=symbol, account=1, lot=100))
        s.configure(c, cfg)
        yield c


def check(c, acc, holdings, cash=0, confirm=None, available=None, date=DAY, ask=1002):
    positions = [
        s.Balance(
            symbol=symbol,
            quantity=qty,
            available=qty,
            price=1000 if symbol == s.GOLD else 1,
            ask=ask if symbol == s.GOLD else None,
        )
        for symbol, qty in holdings.items()
    ]
    return s.statement(
        c,
        s.Statement(
            account=acc,
            day=date,
            cash=cash,
            available_cash=cash if available is None else available,
            positions=positions,
            confirm=confirm,
        ),
    )


def broker(c, qty=(25000, 25000, 25000), **kw):
    return check(c, 1, dict(zip(LABELS, qty, strict=True)), **kw)


def bank(c, qty=25, **kw):
    return check(c, 2, {s.GOLD: qty}, **kw)


def test_empty_book_is_not_a_holding(db):
    with db.txn(write=True) as c:
        legacy_book(c)
        legacy_book(c)
        jobs.reconcile(c)
        plan = rb.calculate(c)
        assert len(plan["missing"]) == 5 and plan["total"] is None
        assert {b["target"] for b in plan["buckets"]} == {25000}
        assert all(x["value"] is None for x in plan["buckets"])
        assert not plan["orders"] and not plan["live"]
        assert not journal(c) and len(s.strategy(c).channels) == 2
        with pytest.raises(Problem):
            rb.close_month(c, plan["revision"], "")


def test_inflight_manual_plan_update_blocks_monthly_review(work):
    c = work
    broker(c)
    bank(c)
    plan = rb.calculate(c)
    key = jobs.enqueue(c, jobs.Request(mode="sync", online=True, plan_only=True))
    with pytest.raises(Problem, match="月度行情还在更新"):
        rb.close_month(c, plan["revision"], "")
    jobs.cancel(c, key)
    assert rb.close_month(c, plan["revision"], "")["closed"]


def test_monthly_review_is_frozen_and_does_not_book_fills(work):
    c = work
    assert broker(c)["opening"] and bank(c)["opening"]
    assert not broker(c)["opening"]
    before = journal(c)
    jobs.reconcile(c)
    jobs.reconcile(c)
    p = rb.calculate(c)
    assert p["status"] == "balanced" and p["total"] == 100000
    assert len(rb.history(c)) == 1 and rb.history(c)[0]["plan"]["revision"] == p["revision"]
    assert c.execute("SELECT COUNT(*) FROM alerts WHERE resolved IS NULL").fetchone()[0] == 1
    mark(c, Price(symbol="TEST-N", day=DAY, price=2))
    with pytest.raises(Problem, match="发生变化"):
        rb.close_month(c, p["revision"], "")
    r = rb.close_month(c, rb.calculate(c)["revision"], "本月复核")
    jobs.reconcile(c)
    assert journal(c) == before and r["closed"] and r["plan"]["orders"]
    assert not c.execute("SELECT 1 FROM alerts WHERE resolved IS NULL").fetchone()
    with pytest.raises(Problem, match="已复核"):
        rb.close_month(c, rb.calculate(c)["revision"], "")
    mark(c, Price(symbol="TEST-N", day=DAY, price=3))
    assert rb.monthly(c)["plan"]["revision"] == r["plan"]["revision"]
    other = (DAY.replace(day=1) + timedelta(days=32)).replace(day=1)
    assert rb.monthly(c, other)["plan"]["status"] == "waiting"
    assert len(rb.history(c)) == 2


def test_account_restrictions_bid_ask_and_fee(work):
    c = work
    cfg = s.strategy(c)
    for r in cfg.routes[1:]:
        r.min_fee = D(5)
    s.configure(c, cfg)
    broker(c, (30000, 20000, 25000))
    bank(c, 20, cash=5000)
    p = rb.calculate(c)
    assert [(o["side"], o["quantity"]) for o in p["orders"]] == [
        ("sell", 5000),
        ("buy", D("4.99")),
        ("buy", 4900),
    ]
    assert p["orders"][1]["price"] == 1002
    assert p["orders"][2]["depends_on_sales"]
    for f in p["funds"]:
        assert f["remaining"] == f["start"] + f["sales"] - f["buys"] - f["fees"] >= 0
    assert sum(x["residual"] for x in p["buckets"]) == D("110")
    assert p["warnings"]


def test_discount_excluded_cash_and_limited_sell(work):
    c = work
    broker(c, (10000, 25000, 25000), cash=20000, available=0)
    bank(c, 40)
    item = s.Statement.model_validate(
        {
            "account": 2,
            "cash": 0,
            "available_cash": 0,
            "day": DAY,
            "positions": [{"symbol": s.GOLD, "quantity": 40, "available": 1, "price": 1000}],
        }
    )
    s.statement(c, item)
    result = rb.calculate(c)
    assert result["total"] == 100000 and portfolio(c)["value"] == 120000
    assert [o["quantity"] for o in result["orders"]] == [1]
    assert result["status"] == "limited" and result["funds"][0]["remaining"] == 0


def test_freshness_and_readiness(work):
    c = work
    broker(c)
    bank(c)
    assert not rb.calculate(c)["missing"]
    assert rb.calculate(c, DAY + timedelta(days=1))["missing"]
    assert rb.calculate(c, DAY + timedelta(days=7))["status"] == "waiting"
    add_entry(c, Entry(account=1, day=DAY, kind="deposit", amount=30, ref="new"))
    assert s.checked(c, s.strategy(c))[1]["status"] == "changed"
    assert not rb.calculate(c)["orders"]
    assert broker(c, cash=30)["saved"]
    assert rb.calculate(c)["total"] == 100030


def test_reconcile_mismatch_is_not_performance(work):
    c = work
    broker(c)
    bank(c)
    before = journal(c)
    preview = broker(c, (25100, 25000, 25000), cash=20)
    assert not preview["saved"] and before == journal(c)
    assert len(preview["changes"]) == 2
    with pytest.raises(Problem, match="已变化"):
        broker(c, (25100, 25000, 25000), cash=30, confirm=preview["token"])
    broker(c, (25100, 25000, 25000), cash=20, confirm=preview["token"])
    snapshot = portfolio(c)
    assert snapshot["value"] == 100120 and snapshot["twr"] is None
    assert snapshot["pnl"] is snapshot["net"] is snapshot["irr"] is None
    assert [e["kind"] for e in journal(c)[len(before) :]] == ["balance", "holding"]


def test_multiple_brokers_can_hold_the_same_instrument(work):
    c = work
    key = account(c, Account(name="第二家券商"))
    config = s.strategy(c)
    config.channels.append(s.Channel(provider="ths", account=key))
    config.routes.append(s.Route(bucket="nasdaq", symbol="TEST-N", account=key, lot=100))
    s.configure(c, config)
    broker(c, (10000, 25000, 25000))
    bank(c)
    check(c, key, {"TEST-N": 5000}, cash=10000)
    result = rb.calculate(c)
    assert result["buckets"][0]["value"] == 15000
    assert len(result["orders"]) == 1
    assert result["orders"][0]["account"] == key
    config.routes.pop()
    with pytest.raises(Problem, match="不能直接移除"):
        s.configure(c, config)


def test_balance_and_instrument_guards(work):
    with pytest.raises(ValidationError):
        s.Balance(symbol=s.GOLD, quantity=1, available=2)
    with pytest.raises(ValidationError):
        s.Balance(symbol=s.GOLD, quantity=1, available=1, price=1000, ask=990)
    with pytest.raises(ValidationError):
        s.Route(symbol="123456.SH", account=1, bucket="nasdaq", lot=1)
    with pytest.raises(Problem, match="全部策略"):
        check(work, 1, {"TEST-N": 1})
    with pytest.raises(Problem):
        rb.amounts({"gold": D(100)}, D(0))
    config = s.strategy(work)
    config.enabled = False
    s.configure(work, config)
    assert rb.monthly(work) is None


def test_missing_gold_ask_and_unit_cannot_suggest_purchase(work):
    broker(work, (25000, 25000, 25000))
    bank(work, 0, cash=25000, ask=None)
    r = rb.calculate(work)
    assert r["status"] == "limited" and not r["orders"]
    bank(work, 0, cash=25000)
    cfg = s.strategy(work)
    cfg.routes[0].lot = None
    s.configure(work, cfg)
    assert not rb.calculate(work)["orders"]


def test_statement_extraction_is_preview_only(work):
    values = parse(
        work,
        1,
        "账户资料（不要返回）\n资金余额: 12,341.20\n可用资金 1,000.01\n证券代码\t证券名称\t股票余额\t可用余额\t市价\t成本价\nTEST-N\t测试\t10,000\t9000\t1.32\t0.9\nUNKNOWN\t其他\t20\t20\t20\t10",
    )
    assert values["cash"] == "12341.20" and values["available_cash"] == "1000.01"
    assert values["positions"] == {
        "TEST-N": {"quantity": "10000", "available": "9000", "price": "1.32", "cost": "0.9"}
    }
    assert "账户资料" not in str(values)
    values = parse(
        work,
        2,
        "兴业银行\n可赎回 3.60克\n持有克数(克) 3.75\n买入价 780\n银行买入价 752.51元/克\n客户买入价 758.03",
    )
    assert values["positions"][s.GOLD] == {
        "quantity": "3.75",
        "available": "3.60",
        "price": "752.51",
        "ask": "758.03",
    }
    values = parse(work, 2, "持有克数 4\n买入价 780\n卖出价 750")
    assert values["positions"][s.GOLD] == {"quantity": "4"}
    for text in ["交易验证码 12345", "民生银行 持有克数 1", "账户 120.00"]:
        with pytest.raises(Problem):
            parse(work, 2, text)
    assert not journal(work)


@given(st.integers(1, 10**10))
def test_split_never_loses_a_cent(n):
    parts = rb.split(D(n) / 100)
    assert sum(parts.values()) == D(n) / 100
    assert max(parts.values()) - min(parts.values()) <= D("0.01")


def test_reviewed_plan_tracks_real_partial_fills_and_void(work):
    from quantagent.ledger import void_entry

    c = work
    broker(c, (30000, 20000, 25000))
    bank(c)
    plan = rb.calculate(c)
    rb.close_month(c, plan["revision"], "等实际回报")
    item = Entry(
        kind="sell",
        account=1,
        day=DAY,
        symbol="TEST-N",
        quantity=100,
        price="1.222",
        fee=5,
        ref="A",
    )
    key, _ = add_entry(c, item)
    for _ in range(2):
        rb.record_fill(c, plan["month"], plan["revision"], key, item)
    progress = rb.history(c)[0]
    assert progress["filled"]["1:TEST-N"] == {
        "count": 1,
        "gross": D("122.20"),
        "fees": 5,
        "quantity": 100,
    }
    assert progress["plan"]["revision"] == plan["revision"]
    with pytest.raises(Problem, match="已经复核"):
        rb.record_fill(c, plan["month"], "a" * 64, key, item)
    void_entry(c, key, "更正")
    assert rb.history(c)[0]["filled"] == {}


def test_reserve_local_cash_for_only_eligible_broker(work):
    key = account(work, Account(name="第二家"))
    cfg = s.strategy(work)
    cfg.channels.append(s.Channel(provider="ths", account=key))
    cfg.routes.append(s.Route(bucket="nasdaq", symbol="TEST-N", account=key, lot=100))
    s.configure(work, cfg)
    broker(work, (15000, 20000, 25000), cash=5000)
    bank(work)
    check(work, key, {"TEST-N": 0}, cash=10000)
    result = rb.calculate(work)
    assert not result["warnings"]
    assert [(o["account"], o["symbol"], o["amount"]) for o in result["orders"]] == [
        (1, "TEST-T", 5000),
        (key, "TEST-N", 10000),
    ]


def test_split_never_resurrects_an_old_quote(work):
    before = DAY - timedelta(days=1)
    broker(work, date=before)
    bank(work)
    add_entry(
        work, Entry(day=DAY, kind="split", symbol="TEST-N", account=1, quantity=50000, ref="split")
    )
    s.statement(
        work,
        s.Statement.model_validate(
            {
                "account": 1,
                "day": DAY,
                "cash": 0,
                "available_cash": 0,
                "positions": [
                    {"symbol": k, "quantity": qty, "available": qty}
                    for k, qty in zip(LABELS, [50000, 25000, 25000], strict=True)
                ],
            }
        ),
    )
    assert portfolio(work)["value"] is None
    r = rb.calculate(work)
    assert any("TEST-N" in m for m in r["missing"]) and not r["orders"]
    mark(work, Price(symbol="TEST-N", day=DAY, price=".50"))
    assert rb.calculate(work)["status"] == "balanced"


def test_isolated_wallet_shortfall_includes_spread_and_minimum_fee(work):
    cfg = s.strategy(work)
    cfg.routes[0].min_fee = D("3.5")
    s.configure(work, cfg)
    broker(work, (0, 0, 0), cash=100000)
    bank(work, 0)
    p = rb.calculate(work)
    assert [o["quantity"] for o in p["orders"]] == [25000, 25000, 25000]
    assert p["funds"][0]["remaining"] == 25000
    assert p["funds"][1]["remaining"] == 0
    assert any("25,053.50 CNY" in w and "未跨账户调款" in w for w in p["warnings"])
    assert all("手填" in i["quote"]["source"] for b in p["buckets"] for i in b["instruments"])


def test_cash_reserve_check_includes_non_participating_accounts(work):
    from quantagent.db import save_setting

    c = work
    save_setting(c, "policy", {"reserve": "12000"})
    broker(c, (0, 0, 0), cash=85000, available=75000)
    bank(c, 25)
    p = rb.calculate(c)
    assert p["total"] == 100000 and p["projected_cash"] == 10000
    assert p["status"] == "limited" and any("低于储备线" in w for w in p["warnings"])
    acc = account(c, Account(name="其他储备"))
    add_entry(c, Entry(account=acc, kind="deposit", amount=2000, ref="extra", day=DAY))
    p = rb.calculate(c)
    assert p["projected_cash"] == 12000 and p["total"] == 100000
    assert p["status"] == "ready"


def test_third_account_native_cash_and_fx_provenance(work):
    c = work
    other = account(c, Account(name="美元账户", currency="USD"))
    symbol = "TEST.US"
    instrument(c, Instrument(symbol=symbol, name="样本", category="etf", currency="USD"))
    cfg = s.strategy(c)
    cfg.channels.append(s.Channel(account=other, provider="other"))
    cfg.routes = [r for r in cfg.routes if r.bucket != "treasury"]
    cfg.routes.append(s.Route(account=other, bucket="treasury", symbol=symbol, lot=1))
    s.configure(c, cfg)
    check(c, 1, {"TEST-N": 25000, "TEST-D": 25000})
    bank(c, 25)
    s.statement(
        c,
        s.Statement(
            account=other,
            day=DAY,
            cash=4000,
            available_cash=4000,
            positions=[s.Balance(symbol=symbol, quantity=0, available=0, price=100)],
        ),
    )
    assert rb.calculate(c)["status"] == "waiting"
    mark(c, Price(symbol="FX.USD", day=DAY, price="7.01", source="测试参考汇率"))
    p = rb.calculate(c)
    assert p["total"] == 103040 and p["cash"] == 28040
    assert p["funds"][-1]["fx_quote"]["source"] == "测试参考汇率"
    assert p["projected_cash"] == D("2804.00")
    assert len(p["orders"]) == 1 and p["orders"][0]["quantity"] == 36
    assert p["orders"][0]["currency"] == "USD" and p["orders"][0]["amount"] == 3600


def test_monthly_price_permission_is_narrow_and_revocable(db):
    with db.txn(write=True) as c:
        legacy_book(c)
        cfg = s.strategy(c)
        for symbol in ["599991.SH", "159999.SZ", "UNRELATED.US"]:
            instrument(
                c,
                Instrument(
                    symbol=symbol,
                    name="测试",
                    category="etf",
                    currency="USD" if symbol.endswith(".US") else "CNY",
                ),
            )
        jobs.reconcile(c)
        assert not c.execute("select 1 from runs").fetchone()
        cfg.update_quotes = True
        s.configure(c, cfg)
        jobs.reconcile(c)
        assert not c.execute("select 1 from runs").fetchone()
        cfg.routes.extend(
            [
                s.Route(account=1, bucket="nasdaq", symbol="599991.SH"),
                s.Route(account=1, bucket="dividend", symbol="159999.SZ"),
            ]
        )
        s.configure(c, cfg)
        for _ in range(3):
            jobs.reconcile(c)
        (key,) = c.execute("select id from runs").fetchone()
        request = jobs.read_run(c, key)["request"]
        assert request["mode"] == "sync" and request["online"] and not request["use_model"]
        assert request["symbols"] == ["159999.SZ", "599991.SH"]
        cfg.update_quotes = False
        s.configure(c, cfg)
        jobs.reconcile(c)
        assert jobs.read_run(c, key)["state"] == "cancelled"
        cfg.update_quotes = True
        s.configure(c, cfg)
        jobs.reconcile(c)
        assert c.execute("select count(*) from runs").fetchone()[0] == 1
        next_month = (DAY.replace(day=1) + timedelta(days=32)).replace(day=1)
        jobs.plan_quotes(c, cfg.model_dump(), rb.monthly(c, next_month))
        assert c.execute("select count(*) from runs where state='queued'").fetchone()[0] == 1


def test_matching_quote_can_be_reused_but_stale_ids_are_rejected(work):
    c = work
    mark(c, Price(day=DAY, symbol="TEST-N", price="1.234", source="公开报价"), manual=False)
    key = c.execute("SELECT id FROM marks WHERE symbol='TEST-N'").fetchone()[0]
    item = s.Statement(
        account=1,
        cash=200,
        available_cash=100,
        day=DAY,
        positions=[
            s.Balance(symbol="TEST-N", quantity=200, available=200, price="1.234", quote_id=key),
            s.Balance(symbol="TEST-T", quantity=0, available=0),
            s.Balance(symbol="TEST-D", quantity=0, available=0),
        ],
    )
    assert s.statement(c, item)["opening"]
    assert c.execute("SELECT COUNT(*) FROM marks").fetchone()[0] == 1
    assert rb.calculate(c)["buckets"][0]["instruments"][0]["quote"]["source"] == "公开报价"
    mark(c, Price(day=DAY, symbol="TEST-N", price="1.240", source="公开报价"), manual=False)
    with pytest.raises(Problem, match="同日报价已变化"):
        s.statement(c, item)
