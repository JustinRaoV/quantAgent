"""Causality and accounting are behavioral requirements, not just documentation."""

from datetime import date
from decimal import Decimal as D

import numpy as np
import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from pydantic import ValidationError

from quantagent.db import Problem
from quantagent.equity.archive import LISTED, NO_PRINT, ST, UNCERTAIN
from quantagent.equity.broker import Book, Lot, dividend_rate, fees, round_order, sell_fifo
from quantagent.equity.builder import distributions, total_returns
from quantagent.equity.signals import percentiles, rank
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import Mandate, Selector
from tests.equity_seed import CODES, ETF, sample

START = date(2023, 7, 3)
END = date(2023, 10, 26)


def pick(field="momentum20", **changes):
    return Selector(
        **(
            dict(
                boards=["沪市主板", "深市主板", "科创板", "创业板"],
                count=2,
                min_age=20,
                min_amount=100,
                buffer=0,
                factors=[dict(field=field, direction="high", weight=1)],
            )
            | changes
        )
    )


def mandate(selector=None, anchors=None, **changes):
    if selector is None and anchors is None:
        anchors = [(0, 100)]
    return Mandate(
        **(
            dict(
                name="研究用",
                capital="100000",
                start=START,
                end=END,
                frequency="monthly",
                fee_bps=0,
                slippage_bps=0,
                min_fee=0,
                selector=selector,
                benchmark=None,
                fixed=[dict(symbol=CODES[j], weight=w) for j, w in anchors or []],
            )
            | changes
        )
    )


def retire(m, j, i):
    m.assets[j]["exit"] = m.dates[i].isoformat()
    m.exits[i].append(j)
    m.flags[i:, j] = 0
    m.close[i:, j] = 0
    m.opening[i:, j] = 0
    m.volume[i:, j] = 0


def test_tied_percentiles_direction_blend_and_tie_breaking():
    assert list(percentiles(np.array([7, 7, 1, 8, 7]), True)) == [50, 50, 0, 100, 50]
    assert list(percentiles(np.array([7, 7, 1, 8, 7]), False)) == [50, 50, 100, 0, 50]
    assert list(percentiles(np.array([5]), True)) == [50]
    m = sample()
    i = 900
    m.change[i, 0] = 0.20
    m.change[i, 1] = 0.15
    m.change[i, 2] = 0.05
    m.amount[: i + 1, 0] = 3000
    s = mandate(
        pick(
            factors=[
                dict(field="momentum20", direction="high", weight=80),
                dict(field="turnover20", direction="high", weight=20),
            ]
        )
    )
    w, r = rank(m, i, s, set())
    assert w == {1: D(50), 0: D(50)}
    assert r["rows"][0]["score"] == pytest.approx(0.8 * (1000 / 11) + 0.2 * (600 / 11), abs=1e-5)
    assert r["rows"][1]["score"] == 80
    assert r["pool"] == r["eligible"] + sum(r["excluded"].values())
    m.change[i] = 0
    w, _ = rank(m, i, mandate(pick()), set())
    assert list(w) == [0, 6]  # effective codes 000001 then 000002


def test_future_edits_cannot_rewrite_selection_orders_or_nav_prefix():
    m = sample(flat=False)
    s = mandate(pick("dividend365"), [(ETF, 30)], benchmark=CODES[ETF], frequency="weekly")
    cutoff = m.dates.index(date(2023, 9, 7))
    short = s.model_copy(update={"end": m.dates[cutoff]})
    baseline = simulate(short, m)
    # Entire future market, including a later retirement, risk flag, payout and opening prices.
    retire(m, 11, cutoff + 6)
    m.flags[cutoff + 1 :, 2:6] |= ST
    m.change[cutoff + 1 :, 0:10] = 0.18
    m.opening[cutoff + 1 :, 1:5] = 109990
    m.trailing[cutoff + 1 :, 2:7] = 300
    m.actions[cutoff + 3][5] = dict(cash="0.3", pay=str(m.dates[cutoff + 4]))
    assert simulate(short, m) == baseline
    longer = simulate(s, m)
    assert longer["curve"][: baseline["sessions"]] == baseline["curve"]
    assert [x for x in longer["orders"] if x["day"] <= short.end] == baseline["orders"]
    assert [x["screen"] for x in longer["cycles"] if x["first"] <= short.end] == [
        x["screen"] for x in baseline["cycles"]
    ]


def test_stock_eligible_before_delisting_no_ghost_liquidation_no_survivor_filter():
    m = sample()
    i = m.dates.index(START)
    m.change[i - 1, 1] = 0.45
    m.flags[i + 2 : i + 6, 1] = LISTED | NO_PRINT
    retire(m, 1, i + 6)
    r = simulate(mandate(pick(count=1), frequency="once"), m)
    assert r["cycles"][0]["screen"]["rows"][0]["symbol"] == CODES[1]
    assert r["orders"][0]["symbol"] == CODES[1]
    assert r["stats"]["delistings"] == 1 and r["stats"]["stale_days"] == 4
    assert r["stats"]["return_pct"] < -95
    assert len(r["orders"]) == 1 and not r["positions"][0]["shares"]
    assert r["curve"][6]["value"] == r["curve"][6]["cash"]
    assert rank(m, i + 6, mandate(pick()), set())[1]["pool"] == ETF - 1


def test_100_percent_loss_remains_in_curve_after_exit():
    m = sample()
    i = m.dates.index(START)
    retire(m, 1, i + 3)
    # 10,000 shares at 10 plus the CNY 1 transfer fee, leaving zero idle cash.
    r = simulate(mandate(anchors=[(1, 100)], frequency="once", buy_gap_pct=0, capital=100001), m)
    assert r["stats"]["return_pct"] == -100 and r["curve"][-1]["value"] == 0
    assert r["months"][0]["months"][7] is None


def test_filters_are_as_of_signal_and_exclude_fixed_names():
    m = sample()
    i = 918
    m.flags[: i + 3, 7] = 0
    m.flags[i, 2] |= ST
    m.flags[i + 1, 3] |= ST
    m.flags[i, 5] = LISTED | NO_PRINT
    m.flags[i - 6 : i, 4] = LISTED | NO_PRINT
    m.flags[i - 9, 8] |= UNCERTAIN
    m.amount[:, 6] = 10
    m.amount[:, 3] = 90000  # Liquid today, ST tomorrow, still eligible at this close.
    m.listing[9] = i - 10
    w, r = rank(m, i, mandate(pick(liquid_top=2), [(0, 50)]), set(), full=True)
    assert r["pool"] == ETF - 1
    assert r["removed"] == dict(
        fixed=[0],
        young=[9],
        st=[2],
        inactive=[5],
        sparse=[4],
        rights=[8],
        illiquid=[6],
        outside=[10, 11],
        invalid=[],
    )
    assert sum(w.values()) == 50 and 3 in w


def test_no_false_future_replacement_for_unfilled_top_selection():
    m = sample()
    t = m.dates.index(START)
    m.change[t - 1, :3] = (0.5, 0.4, 0.3)
    m.flags[t, 0] = LISTED | NO_PRINT
    m.opening[t, 1] = m.upper[t, 1]
    m.change[t, 3] = 2
    r = simulate(mandate(pick(), frequency="once"), m)
    assert {o["reason"] for o in r["orders"]} == {"停牌或无有效开盘", "开盘涨停"}
    assert not r["positions"] and r["stats"]["cash"] == 100000
    assert [x["symbol"] for x in r["cycles"][0]["screen"]["rows"][:2]] == CODES[:2]


def test_no_open_or_current_volume_lookahead_for_order_quantity():
    m = sample()
    t = m.dates.index(START)
    a = mandate(frequency="once")
    m.volume[t - 20 : t, 0] = 1234000
    one = simulate(a, m)["orders"][0]
    m.opening[t, 0] = 101900
    m.close[t, 0] = 105000
    m.volume[t, 0] = 900_000_000
    two = simulate(a, m)["orders"][0]
    assert one["quantity"] == two["quantity"] == 1200
    assert one["reserved"] == two["reserved"] and one["value"] != two["value"]
    m.opening[t, 0] = 102100
    assert simulate(a, m)["orders"][0]["reason"] == "高开超过买入限价"


def test_failed_exit_preserves_position_and_cannot_finance_replacement():
    m = sample()
    i, j = m.dates.index(START), m.dates.index(date(2023, 8, 1))
    m.change[i - 1, 0] = 0.4
    m.change[j - 1, 1] = 0.6
    m.opening[j, 0] = m.lower[j, 0]
    cfg = mandate(pick(count=1), end="2023-08-04")
    failed = simulate(cfg, m)
    assert failed["orders"][1]["reason"] == "开盘跌停"
    assert failed["orders"][2]["placed"] == m.dates[j]
    assert failed["orders"][2]["quantity"] <= 200
    assert failed["positions"][0]["symbol"] == CODES[0]
    m.opening[j, 0] = 100000
    r = simulate(cfg, m)
    assert [(x["side"], x["day"]) for x in r["orders"]] == [
        ("buy", START),
        ("sell", m.dates[j]),
        ("buy", m.dates[j + 1]),
    ]
    assert r["orders"][-1]["quantity"] > 9000
    assert r["cycles"][1]["signal"] == str(m.dates[j - 1])
    assert r["orders"][-1]["reserved"] <= r["orders"][1]["cash"]


def test_buffer_retains_only_eligible_positions_and_leaves_empty_seats_cash():
    m = sample()
    i = 910
    m.change[i, :4] = [0.5, 0.4, 0.3, 0.2]
    cfg = mandate(pick(buffer=1))
    w, r = rank(m, i, cfg, {2, 3})
    assert set(w) == {0, 2} and r["rows"][2]["kept"]
    m.flags[i, 2] |= ST
    assert set(rank(m, i, cfg, {2})[0]) == {0, 1}
    m.flags[i, 1:ETF] |= ST
    assert rank(m, i, cfg, set())[0] == {0: D(50)}
    m.flags[i, 0] |= ST
    assert not rank(m, i, cfg, set())[0]


def test_inverse_vol_allocation_and_zero_variance():
    m = sample()
    i = 900
    m.change[i, 0] = 0.1
    m.change[i, 1] = 0.2
    w, r = rank(m, i, mandate(pick(weighting="inverse_vol"), [(ETF, 25)]), set())
    assert (
        r["eligible"] == 2 and float(w[0]) == pytest.approx(50) and float(w[1]) == pytest.approx(25)
    )


def test_dividend_receivable_pays_after_close_no_double_count_on_sale():
    m = sample()
    i = m.dates.index(START)
    m.actions[i + 2][0] = dict(
        cash="1.0", pay=str(m.dates[i + 6]), announcement=str(m.dates[i - 1])
    )
    m.close[i + 2 :, 0] = 90000
    m.opening[i + 2 :, 0] = 90000
    m.lower[i + 2 :, 0] = 81000
    r = simulate(mandate(frequency="once"), m)
    shares = r["positions"][0]["shares"]
    assert r["stats"]["distributions"] == shares
    assert r["curve"][2]["value"] == r["curve"][1]["value"] == r["curve"][6]["value"]
    assert r["curve"][2]["receivable"] == shares and not r["curve"][6]["receivable"]
    assert r["curve"][6]["cash"] - r["curve"][5]["cash"] == shares
    assert r["positions"][0]["pnl"] == -r["stats"]["trade_cost"]


def test_fifo_lot_tax_and_t_plus_one():
    lots = [Lot(date(2021, 6, 1), 100, D(60)), Lot(date(2023, 6, 2), 100, D(20))]
    assert sell_fifo(lots, 150, date(2023, 7, 1)) == 2
    assert lots[0].shares == 50 and lots[0].taxable == 10
    assert sell_fifo(lots, 50, date(2023, 7, 3)) == 1
    with pytest.raises(Problem, match="当日"):
        sell_fifo([Lot(START, 100)], 1, START)
    assert dividend_rate(date(2022, 6, 1), date(2023, 6, 1)) == D(".1")
    assert dividend_rate(date(2022, 6, 1), date(2023, 6, 2)) == 0


def test_unknown_corporate_action_only_blocks_if_actually_held():
    m = sample()
    i = m.dates.index(START)
    m.flags[i + 1, 1] |= UNCERTAIN
    simulate(mandate(), m)
    m.flags[i + 1, 0] |= UNCERTAIN
    with pytest.raises(Problem, match="持仓行情或除权依据不足"):
        simulate(mandate(), m)


def test_split_accounting_bonus_tax_and_subscription_declined():
    m = sample()
    i = m.dates.index(START)
    m.actions[i + 1][0] = dict(split="2", bonus="0.2", notice=str(m.dates[i - 2]))
    m.close[i + 1 :, 0] = 50000
    m.opening[i + 1 :, 0] = 50000
    m.upper[i + 1 :, 0] = 55000
    m.lower[i + 1 :, 0] = 45000
    m.actions[i + 2][0] = dict(subscription=0.3, subscription_price=4, notice=str(m.dates[i - 4]))
    r = simulate(mandate(frequency="once"), m)
    assert r["positions"][0]["shares"] == 2 * r["orders"][0]["quantity"]
    assert r["curve"][1]["value"] == r["curve"][0]["value"]
    assert r["events"][-1]["kind"] == "配股 · 不参与认购"
    book = Book(mandate(), m)
    book.lots[0] = [Lot(START, 100)]
    book.begin(i + 1)
    assert sell_fifo(book.lots[0], 200, m.dates[i + 3]) == 4


def test_causal_total_return_and_dividend_yield_adjust_only_intervening_splits():
    raw = np.array([(10.0,), (5.0,), (4.0,), (6.0,)], dtype=[("close", "f8")])
    div = np.array([0.0, 0.0, 1.0, 0.0])
    splits = np.array([1.0, 2.0, 1.0, 1.0])
    assert list(total_returns(raw, div, splits)) == [0, 0, 0, 0.5]
    d = np.array([1, 20, 30, 368])
    assert distributions(
        d, np.array([1.0, 0.0, 0.0, 0.0]), splits, raw["close"]
    ).tolist() == pytest.approx([10, 10, 12.5, 0])


def test_fee_calendar_board_lots_and_etf_exemption():
    study = mandate(fee_bps=2, min_fee=5, etf_min_fee=0, etf_fee_bps=1, slippage_bps=3)

    def bill(day, stock=True, sell=True):
        return fees(study, date.fromisoformat(day), stock, sell, D(10000))

    assert bill("2022-04-28")["transfer"] == D(".20")
    assert bill("2022-04-29")["transfer"] == D(".10")
    assert bill("2023-08-27")["stamp"] == 10
    assert bill("2023-08-28")["stamp"] == 5
    assert bill("2023-08-29", sell=False)["stamp"] == 0
    assert bill("2023-08-29", False) == dict(commission=1, transfer=0, stamp=0, slippage=3)
    assert bill("2023-08-29")["commission"] == 5
    assert round_order("科创板", 199) == 0 and round_order("科创板", 201) == 201
    assert round_order("沪市主板", 199) == 100 and round_order("创业板", 52, held=52) == 52
    assert round_order("科创板", 251000) == 100000


@pytest.mark.parametrize(
    ("frequency", "n"),
    [
        ("monthly", 4),
        ("quarterly", 2),
        ("once", 1),
        ("semiannual", 1),
        ("annual", 1),
        ("weekly", 17),
    ],
)
def test_calendar_frequency_and_cost_reconciliation(frequency, n):
    m = sample(flat=False)
    r = simulate(
        mandate(pick(), [(ETF, 30), (0, 20)], frequency=frequency, benchmark=CODES[ETF]), m
    )
    assert r["stats"]["reviews"] == n
    closes = {p["day"]: p for p in r["curve"]}
    for cycle in r["cycles"]:
        close = cycle["closing"]
        assert close["day"] == (cycle.get("buy_day") or cycle["first"])
        tick = closes[close["day"]]
        assert close["nav"] == tick["value"]
        assert close["cash"] == tick["cash"] and close["receivable"] == tick["receivable"]
        assert sum(v["weight"] for v in close["positions"].values()) + close[
            "liquid_weight"
        ] == pytest.approx(100)
        assert sum(v["value"] for v in close["positions"].values()) == tick["stock"] + tick["etf"]
    for tick in r["curve"]:
        assert tick["cash"] >= 0
        assert tick["value"] == tick["cash"] + tick["receivable"] + tick["stock"] + tick["etf"]
        assert "benchmark_drawdown" in tick
    assert sum(p["pnl"] for p in r["positions"]) == r["stats"]["pnl"]
    assert sum(o.get("cost", 0) for o in r["orders"]) == r["stats"]["trade_cost"]


@given(capital=st.integers(1, 500000), gap=st.integers(0, 10), minimum=st.integers(0, 30))
@settings(max_examples=30, deadline=None)
def test_cash_reservations_never_overdraw_even_with_gaps_and_commission_minimum(
    capital, gap, minimum
):
    m = sample()
    cfg = mandate(
        anchors=[(4, 31), (ETF, 44), (0, 25)],
        capital=capital,
        min_fee=minimum,
        buy_gap_pct=gap,
        fee_bps=3,
        slippage_bps=2,
    )
    r = simulate(cfg, m)
    assert all(p["cash"] >= 0 for p in r["curve"])
    assert all(
        o["value"] + o["cost"] <= o["reserved"]
        for o in r["orders"]
        if not o["reason"] and o["side"] == "buy"
    )


def test_contracts_reject_non_market_codes_duplicates_overallocation_and_unpinned_history():
    for symbol in ("900901.SH", "920001.BJ", "600001.SZ", "300001.SH", "BTC"):
        with pytest.raises(ValidationError):
            mandate(fixed=[dict(symbol=symbol, weight=100)])
    with pytest.raises(ValidationError):
        mandate(pick(), [(0, 100)])
    with pytest.raises(ValidationError):
        mandate(anchors=[(1, 60), (1, 40)])
    with pytest.raises(ValidationError):
        pick(factors=[dict(field="pe", weight=1, direction="low")])
    with pytest.raises(Problem, match="本版可回测"):
        simulate(mandate(end="2024-11-04"), sample())
    with pytest.raises(Problem, match="不在本版"):
        simulate(mandate(fixed=[dict(symbol="600777.SH", weight=100)]), sample())


def test_merger_suspension_cannot_finance_trades_and_delivered_shares_do_not_double_count():
    m = sample()
    start = m.dates.index(START)
    exit_day = m.dates.index(date(2023, 7, 28))
    listing = m.dates.index(date(2023, 8, 4))
    m.flags[exit_day - 3 : exit_day, 0] = LISTED | NO_PRINT
    retire(m, 0, exit_day)
    m.assets[0]["conversion"] = dict(
        successor=CODES[1],
        units="1",
        received="1.5",
        available=m.meta["dates"][listing],
        source="notice",
        listing="listing",
    )
    m.close[listing:, 1] = 70000
    m.opening[listing:, 1] = 70000
    m.lower[listing:, 1] = 68000
    cfg = mandate(anchors=[(0, 60), (1, 40)])
    assert m.fixed_at(CODES[0], listing - 1) == 0 and m.fixed_at(CODES[0], listing) == 1
    assert (
        1 in rank(m, listing, mandate(pick(), [(0, 20)]), set(), full=True)[1]["removed"]["fixed"]
    )
    r = simulate(cfg, m)
    old, initial_new = [x["quantity"] for x in r["orders"][:2]]
    before = r["curve"][exit_day - start - 1]
    for point in r["curve"][exit_day - start : listing - start]:
        assert point["value"] == before["value"]
        assert point["frozen"] == 10 * old and point["cash"] == before["cash"]
    short = simulate(cfg.model_copy(update={"end": m.dates[listing - 1]}), m)
    assert short["curve"] == r["curve"][: listing - start]
    assert next(p for p in short["positions"] if p["symbol"] == CODES[0])["frozen"]
    assert r["events"][0]["kind"] == "换股 · 原股注销" and "after" not in r["events"][0]
    assert r["events"][1]["after"] == int(old * 1.5)
    assert r["curve"][listing - start]["stock"] == (initial_new + int(old * 1.5)) * 7
    assert r["stats"]["exchanges"] == 1 and not r["stats"]["delistings"]
    assert not any(
        o["symbol"] == CODES[0] and o["placed"] >= m.dates[exit_day] for o in r["orders"]
    )
    assert len(r["cycles"][-1]["targets"]) == 1 and r["cycles"][-1]["targets"][0]["weight"] == 100
    assert sum(p["pnl"] for p in r["positions"]) == r["stats"]["pnl"]


def test_confirmed_exchange_terms_and_date_bounds():
    from quantagent.equity.notices import EXCHANGES

    assert len({s[0] for s in EXCHANGES}) == len(EXCHANGES)
    for old, new, exit_day, units, received, listing, before, after in EXCHANGES:
        assert old != new and listing >= exit_day >= date.fromisoformat(before[2:10]).isoformat()
        assert listing >= date.fromisoformat(after[2:10]).isoformat()
        assert D(units) > 0 and D(received) > 0
    swan = next(row for row in EXCHANGES if row[0] == "000418.SZ")
    assert swan[4] == "1.15144821"


def test_ticker_changes_keep_stock_and_share_count_without_disclosing_future_ticker_to_prior():
    from quantagent.equity.service import Inspection, inspect

    m = sample()
    old = "000003.SZ"
    # The ticker name changes during execution of a previously fixed decision.
    j = 0
    i = m.dates.index(date(2023, 8, 1))
    m.aliases[j] = (i, old)
    assert m.code(j, i - 1) == old and m.code(j, i) == CODES[j]
    m.change[m.dates.index(START) - 1, j] = 0.4
    s = mandate(pick(buffer=4), [(ETF, 30)])
    r = simulate(s, m)
    first, second = r["cycles"][:2]
    assert first["closing"]["positions"][old]["shares"] > 0
    assert old in second["prior"] and CODES[j] not in second["prior"]
    replay = inspect(
        Inspection(
            study=s, signal=m.dates[i - 1], prior=second["prior"], fingerprint=m.fingerprint
        ),
        m,
    )
    assert replay["rows"][1]["symbol"] == old
    assert second["closing"]["positions"][old]["symbol"] == CODES[j]
    assert (
        second["closing"]["positions"][old]["shares"]
        == first["closing"]["positions"][old]["shares"]
    )
    with pytest.raises(Problem, match="有效代码"):
        m.lookup_at(CODES[j], i - 1)


def test_last_day_pending_orders_are_disclosed_no_premature_credit():
    m = sample()
    i = m.dates.index(START)
    m.change[i - 1, 4] = 0.1
    m.change[m.dates.index(date(2023, 8, 1)) - 1, 3] = 0.1
    s = mandate(pick(count=1), end="2023-08-01")
    r = simulate(s, m)
    last = r["cycles"][-1]
    assert last["pending"] == 1 and last["deferred"]
    assert len(r["preview"]["pending"]) == 1 and "review" not in r["preview"]
    assert r["preview"]["pending"][0]["symbol"] == CODES[3]
    assert not last["closing"]["positions"] and last["closing"]["liquid_weight"] == 100
    longer = simulate(s.model_copy(update={"end": date(2023, 8, 2)}), m)
    next_day = longer["cycles"][-1]
    assert next_day["targets"] == last["targets"]
    assert CODES[3] in next_day["closing"]["positions"]
    assert next_day["closing"]["day"] > last["closing"]["day"]
    assert (
        next(o for o in longer["orders"] if o["symbol"] == CODES[3])["quantity"]
        == r["preview"]["pending"][0]["quantity"]
    )


def test_period_end_preview_is_same_as_a_next_cycle_decision_but_never_an_extra_fill():
    m = sample(flat=False)
    spec = mandate(pick(), [(ETF, 40)], end="2023-07-31")
    past = simulate(spec, m)
    preview = past["preview"]["review"]
    assert past["stats"]["reviews"] == 1
    assert preview["nav"] == past["stats"]["ending"] and preview["cash"] == past["stats"]["cash"]
    m.opening[m.dates.index(spec.end) + 1, :] = 1200000
    assert past == simulate(spec, m)
    later = simulate(spec.model_copy(update={"end": date(2023, 8, 2)}), m)
    cycle = later["cycles"][1]
    for key in ("signal", "screen", "prior", "cash", "nav"):
        assert preview[key] == cycle[key]
    assert [(t["symbol"], t["target"]) for t in preview["targets"]] == [
        (t["symbol"], t["target"]) for t in cycle["targets"]
    ]
    for ticket in past["preview"]["tickets"]:
        receipt = next(
            o
            for o in later["orders"]
            if o["symbol"] == ticket["symbol"] and o["placed"] == spec.end
        )
        assert all(
            ticket[field] == receipt[field]
            for field in ("side", "reference", "quantity", "limit", "reserved", "volume_cap")
        )
    assert simulate(spec.model_copy(update={"frequency": "once"}), m)["preview"] is None


def test_preview_reserves_at_limit_no_assumed_proceeds_or_future_print():
    m = sample()
    s = mandate(pick(count=1), end="2023-07-31", min_fee=5, slippage_bps=8)
    i = m.dates.index(START)
    j = m.dates.index(s.end)
    m.change[i - 1, 0] = 0.1
    m.change[j, 2] = 0.3
    planned = simulate(s, m)["preview"]
    assert planned["review"]["deferred"]
    assert [t["side"] for t in planned["tickets"]] == ["sell"]
    m.opening[i, 0] = m.upper[i, 0]  # no position, full cash still on hand
    empty = simulate(s, m)["preview"]
    assert not empty["review"]["deferred"]
    (order,) = empty["tickets"]
    assert order["quantity"] % 100 == 0 and order["quantity"] > 0 and order["side"] == "buy"
    assert order["limit"] * order["quantity"] < order["reserved"] <= s.capital
    m.opening[j + 1, 2] = m.upper[j + 1, 2]
    receipt = simulate(s.model_copy(update={"end": m.dates[j + 2]}), m)["orders"][-1]
    assert receipt["quantity"] == order["quantity"] and receipt["reason"] == "开盘涨停"


def test_optional_affordability_screen_uses_minimum_board_lot_and_prior_close_not_open():
    m = sample()
    i = m.dates.index(START) - 1
    # 10k initial ticket budget. A 98 yuan close fits 100 shares at 99.96 until fees.
    cfg = mandate(pick(count=6, affordable=True), [(ETF, 40)], min_fee=5)
    m.close[i, :4] = [980000, 979900, 970000, 1000000]
    m.close[i, 4] = 490000  # 200 shares minimum on the STAR board
    _, audit = rank(m, i, cfg, set(), full=True)
    assert audit["removed"]["ticket"] == [0, 3, 4]
    m.opening[i + 1, :] = 100
    assert rank(m, i, cfg, set(), full=True)[1] == audit
    no_fees = cfg.model_copy(update={"min_fee": D(0)})
    assert rank(m, i, no_fees, set(), full=True)[1]["removed"]["ticket"] == [3]
    assert "ticket" not in rank(m, i, mandate(pick()), set(), full=True)[1]["removed"]


def test_reorganization_with_no_retail_shares_is_a_dated_receipt_not_a_windfall():
    m = sample()
    i = m.dates.index(START)
    event = dict(placement=True, source="public", notice=str(m.dates[i + 2]))
    m.actions[i + 3][0] = event
    spec = mandate(anchors=[(0, 100)], frequency="once")
    full = simulate(spec, m)
    (receipt,) = full["events"]
    assert receipt["kind"] == "重整 · 持股不变" and receipt["after"] == receipt["shares"]
    assert receipt["source"] == "public" and receipt["announcement"] == str(m.dates[i + 2])
    m.flags[i + 3, 0] |= UNCERTAIN
    with pytest.raises(Problem, match="重整"):
        simulate(spec, m)
    early = simulate(spec.model_copy(update={"end": m.dates[i + 2]}), m)
    assert early["orders"] == full["orders"] and not early["events"]
