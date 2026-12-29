"""Small deterministic examples for prices, rights, costs and chronological order."""

from datetime import date, timedelta
from decimal import Decimal as D

import pytest
from hypothesis import given, settings
from hypothesis import strategies as st
from pydantic import ValidationError

from quantagent.backtest import Coverage, Tape, calendar, month_table, performance, simulate
from quantagent.db import Problem, now
from quantagent.history import Bar, Dividend, Series, Split
from quantagent.studies import Allocation, Part, Study

A, B, C = "510300.SH", "159915.SZ", "511010.SH"
DAYS = [date(2024, 1, 29) + timedelta(days=n) for n in (0, 1, 2, 3, 4, 7, 8, 9, 10)]


def prices(code, closes, opens=None, days=DAYS, **extra):
    bars = [Bar(day=days[i], open=(opens or closes)[i], close=v) for i, v in enumerate(closes)]
    return Series(
        symbol=code,
        name=code,
        fetched=now(),
        bars=bars,
        dividends=extra.get("dividends", []),
        splits=extra.get("splits", []),
    )


class Offline:
    def __init__(self, *series, previous=()):
        # The input supplies a distinct, pre-sample observation. Never infer it from
        # an opening print, even for a fixed-weight reference portfolio.
        if previous:
            series = tuple(
                item.model_copy(
                    update={
                        "bars": [
                            Bar(day=item.bars[0].day - timedelta(days=3), open=price, close=price),
                            *item.bars,
                        ]
                    }
                )
                for item, price in zip(series, previous, strict=True)
            )
        self.cache = {s.symbol: s for s in series}

    def get(self, symbol):
        s = self.cache[symbol]
        return s, s.metadata()


def part(mode="hold", symbols=(A,), **kwargs):
    return Part(
        **{
            "name": mode,
            "mode": mode,
            "weight": 100,
            "lookback": 2,
            "targets": [
                Allocation(symbol=s, weight=None if mode == "momentum" else 100 / len(symbols))
                for s in symbols
            ],
        }
        | kwargs
    )


def study(parts=None, **kwargs):
    return Study(
        **{
            "name": "测试",
            "capital": 10000,
            "fee_bps": 0,
            "min_fee": 0,
            "slippage_bps": 0,
            "buy_gap_pct": 0,
            "benchmark": None,
            "start": DAYS[0],
            "end": DAYS[4],
            "parts": [part()] if parts is None else parts,
        }
        | kwargs
    )


def test_unfilled_benchmark_must_not_report_cash_as_a_zero_percent_market_return():
    history = Offline(prices(A, [10] * 5), prices(B, [12] * 5), previous=(10, 10))
    result = simulate(study(benchmark=B), history)
    assert result["stats"]["trade_count"] == 1
    assert result["benchmark"] is None and "超过买入限价" in result["benchmark_issue"]
    assert not any("benchmark" in row for row in result["curve"])


def test_hold_marks_from_open_including_first_day_fee_and_actual_lots():
    history = Offline(prices(A, [11, 12, 10, 11, 11], opens=[10] * 5), previous=(10,))
    run = simulate(study(fee_bps=2, min_fee=5, slippage_bps=1, benchmark=A), history)
    cost = D("5.90")
    assert run["trades"][0]["quantity"] == 900
    assert run["trades"][0]["cash"] == 1000 - cost
    assert run["curve"][0]["value"] == 10900 - cost
    assert run["stats"]["ending"] == 10900 - cost
    assert run["stats"]["pnl"] == 900 - cost
    assert run["stats"]["peak_day"] == DAYS[1] and run["stats"]["trough_day"] == DAYS[2]
    assert run["stats"]["max_drawdown"] == pytest.approx(float(-1800 / (11800 - cost) * 100))
    assert run["stats"]["return_pct"] == run["benchmark"]["return_pct"]
    assert run["stats"]["trade_cost"] == run["benchmark"]["trade_cost"] == cost
    assert run["parts"][0]["trade_cost"] == cost
    assert run["stats"]["cagr"] is None and run["stats"]["sharpe"] is None


def test_dividend_is_receivable_before_payment_then_available_to_buy():
    series = prices(A, [10, 9, 9, 9, 9], dividends=[Dividend(ex=DAYS[1], pay=DAYS[4], cash=1)])
    first = simulate(study([part("rebalance")], end=DAYS[3]), Offline(series, previous=(10,)))
    assert first["stats"]["pending"] == 1000 and first["stats"]["cash"] == 0
    assert first["stats"]["ending"] == 10000 and len(first["trades"]) == 1
    last = simulate(study(), Offline(series, previous=(10,)))
    assert last["stats"]["ending"] == 10000 and last["stats"]["cash"] == 1000
    assert last["stats"]["distributions"] == 1000 and not last["stats"]["pending"]
    late = simulate(study(start=DAYS[1]), Offline(series))
    assert late["stats"]["ending"] == 10000 and not late["events"]


def test_split_after_conversion_date_even_with_halt_and_no_false_signal():
    dates = [DAYS[0], DAYS[1], DAYS[3], DAYS[4]]
    series = prices(A, [10, 10, 2, 2], days=dates, splits=[Split(day=DAYS[2], ratio=5)])
    run = simulate(study(benchmark=B), Offline(series, prices(B, [10] * 5), previous=(10, 10)))
    assert [x["value"] for x in run["curve"]] == [10000] * 5
    assert run["holdings"][0]["quantity"] == 5000
    assert run["events"][0]["day"] == DAYS[3]
    assert run["sources"][0]["missing"] + run["sources"][1]["missing"] == 1
    assert Tape(series).returns == [1, 1, 1, 1]


def test_monthly_band_uses_prior_close_and_sell_cash_before_buy():
    h = Offline(prices(A, [10, 11, 12, 12, 12]), prices(B, [10, 9, 8, 8, 8]), previous=(10, 10))
    run = simulate(study([part("band", (A, B), band_pct=10)], capital=120000), h)
    trades = run["trades"][2:]
    assert [r["side"] for r in trades] == ["sell", "buy"]
    assert [r["quantity"] for r in trades] == [1000, 1500]
    assert [t["day"] for t in trades] == [DAYS[3], DAYS[4]]
    assert [t["placed"] for t in trades] == [DAYS[2], DAYS[3]]
    assert all(t["signal_day"] == DAYS[2] for t in trades)
    assert run["stats"]["cash"] == 0
    for p in (
        part("buy_only", (A, B)),
        part("band", (A, B), band_pct=10.01),
        part("rebalance", (A, B), frequency="quarterly"),
    ):
        assert len(simulate(study([p], capital=120000), h)["trades"]) == 2


def test_suspension_prevents_sale_and_cannot_fund_purchase():
    h = Offline(
        prices(A, [10, 11, 12, 12], days=DAYS[:3] + DAYS[4:5]),
        prices(B, [10, 9, 8, 8, 8]),
        previous=(10, 10),
    )
    run = simulate(study([part("rebalance", (A, B))], capital=100000), h)
    assert run["stats"]["trade_count"] == 2
    assert [(t["day"], t["reason"]) for t in run["unfilled"]] == [
        (DAYS[3], "停牌或无开盘报价"),
        (DAYS[4], "预留资金不足"),
    ]
    assert run["stats"]["cash"] == 0


def test_unfilled_explains_lot_gap_and_reserve_before_open_without_a_phantom_trade():
    history = Offline(prices(A, [9] * 5), previous=(10,))
    for capital, reason, kind in [
        (999, "目标差额不足一手", "gap"),
        (1025, "预留资金不足", "budget"),
    ]:
        cfg = study(capital=capital, min_fee=5, slippage_bps=2, buy_gap_pct=2)
        result = simulate(cfg, history)
        (row,) = result["unfilled"]
        assert row["reason"] == reason and row["qty"] == 0 and row["opening"] is None
        assert row["sizing"] == {
            "constraint": kind,
            "gap": capital,
            "lot_value": 1000,
            "budget": capital,
            "reserve": D("1025.20"),
        }
        assert result["stats"]["cash"] == capital and not result["trades"]
        # A much higher open should have no effect on an infeasible adjustment.
        jumped = simulate(cfg, Offline(prices(A, [12] * 5), previous=(10,)))
        assert jumped["unfilled"] == [row]
    first = simulate(study(capital="1025.20", min_fee=5, slippage_bps=2, buy_gap_pct=2), history)
    assert first["trades"][0]["quantity"] == 100 and not first["unfilled"]


def test_unfilled_reserve_excludes_other_orders_even_when_their_fill_was_cheaper():
    cfg = study([part("hold", (A, B))], capital=2000, buy_gap_pct=2)
    for opening in (9, 10, 11):
        history = Offline(
            prices(A, [10] * 5), prices(B, [10] * 5, opens=[opening] * 5), previous=(10, 10)
        )
        result = simulate(cfg, history)
        ticket = next(t for t in result["unfilled"] if t["symbol"] == A)
        assert ticket["sizing"] == dict(
            constraint="budget", gap=1000, lot_value=1000, budget=980, reserve=1020
        )
        assert ticket["reason"] == "预留资金不足"
        assert ticket["placed"] == ticket["signal_day"] < ticket["day"]


def test_ma_no_future_close_leakage_and_warmup_required():
    series = prices(A, [10, 11, 10, 10, 11], opens=[10, 11, 11, 10, 10])
    config = study([part("ma")], start=DAYS[2])
    run = simulate(config, Offline(series))
    assert [t["side"] for t in run["trades"]] == ["buy", "sell"]
    assert run["trades"][0]["price"] == 11 and run["trades"][0]["signal_day"] == DAYS[1]
    changed = prices(A, [10, 11, 12, 10, 11], opens=[10, 11, 11, 10, 10])
    assert simulate(config, Offline(changed))["trades"][0] == run["trades"][0]
    with pytest.raises(Problem, match="最早可用"):
        simulate(study([part("ma")]), Offline(series))


def test_momentum_uses_positive_returns_and_leaves_unfilled_seats_in_cash():
    h = Offline(prices(A, [10, 11, 12, 12, 10]), prices(B, [11, 10, 9, 9, 10]))
    run = simulate(study([part("momentum", (A, B), top=2)], start=DAYS[3], capital=12000), h)
    assert run["trades"][0]["symbol"] == A
    assert run["trades"][0]["quantity"] == 500 and run["stats"]["cash"] == 6000
    losses = Offline(prices(A, [10, 9, 8, 9, 9]), prices(B, [12, 11, 10, 11, 11]))
    result = simulate(study([part("momentum", (A, B))], start=DAYS[3]), losses)
    assert not result["trades"] and result["stats"]["ending"] == 10000


def test_component_cash_is_separate_and_aggregate_drawdown_uses_total_nav():
    h = Offline(prices(A, [10, 11, 12, 11, 10]), prices(B, [10, 9, 8, 9, 10]), previous=(10, 10))
    cfg = study([part(name="甲", weight=50), part(symbols=(B,), name="乙", weight=50)])
    run = simulate(cfg, h)
    assert all(p["max_drawdown"] < 0 for p in run["parts"])
    assert run["stats"]["max_drawdown"] == run["stats"]["return_pct"] == 0
    assert all(p["initial"] == 5000 for p in run["parts"])
    constrained = simulate(study(cfg.parts, capital=1999.99), h)
    assert len(constrained["trades"]) == 1 and constrained["parts"][1]["small"] == [B]
    assert constrained["stats"]["cash"] == D("999.99")


def test_calendar_and_monthly_returns():
    with pytest.raises(Problem, match="共同历史"):
        calendar(study(start=date(2023, 1, 1)), {A: Tape(prices(A, [10] * 5))})
    table = month_table(DAYS[:5], [110, 110, 120, 115, 90], D(100))
    assert table[0]["months"][:3] == [20, -25, None] and table[0]["total"] == -10
    stats, curve = performance(DAYS[:3], [D(90), D(95), D(100)], D(100))
    assert stats["max_drawdown"] == -10 and len(curve) == 3


@pytest.mark.parametrize(
    "change",
    [
        {"capital": 10000000001},
        {"min_fee": 1001},
        {"fee_bps": -1},
        {"capital": 0},
        {"benchmark": "CIB.GOLD"},
        {"parts": [part(weight=50)]},
        {"parts": [part(weight=50), part(weight=50)]},
        {"end": DAYS[0]},
        {"start": DAYS[4]},
        {"parts": []},
    ],
)
def test_invalid_configuration_rejected(change):
    with pytest.raises(ValidationError):
        study(**change)


@settings(max_examples=35, deadline=None)
@given(cents=st.integers(100, 10000000), weight=st.integers(1, 99), min_fee=st.integers(0, 10))
def test_every_cent_reconciles_without_cross_funding(cents, weight, min_fee):
    h = Offline(prices(A, [10, 11, 12, 11, 12]), prices(B, [3, 3, 3, 3, 3]), previous=(10, 3))
    config = study(
        [part(name="I", weight=weight), part("rebalance", (A, B), name="II", weight=100 - weight)],
        capital=D(cents) / 100,
        fee_bps="2.5",
        min_fee=min_fee,
        slippage_bps=5,
    )
    run = simulate(config, h)
    stats = run["stats"]
    assert sum(a["initial"] for a in run["parts"]) == config.capital
    assert sum(a["ending"] for a in run["parts"]) == stats["ending"]
    assert sum(a["trade_cost"] for a in run["parts"]) == stats["trade_cost"]
    assert stats["trade_cost"] == stats["fees"] + stats["slippage"]
    assert all(t["cash"] >= 0 for t in run["trades"])
    assert sum(a["value"] for a in run["holdings"]) + stats["cash"] == stats["ending"]
    assert sum(a["contribution"] for a in run["parts"]) == pytest.approx(
        stats["return_pct"], abs=2e-6
    )


def test_review_log_keeps_no_action_checks_and_observations_before_trade():
    h = Offline(prices(A, [10, 11, 12, 13, 12]), prices(B, [10, 9, 8, 8, 8]), previous=(10, 10))
    band = simulate(study([part("band", (A, B), band_pct=11)]), h)
    opening, february = band["decisions"]
    assert opening["trigger"] == "initial" and opening["signal_day"] == DAYS[0] - timedelta(days=3)
    assert february["trigger"] == "inside_band" and february["gap"] == 10
    assert february["day"] == DAYS[3] and not february["targets"]
    pick = simulate(study([part("momentum", (A, B))], start=DAYS[3]), h)["decisions"][0]
    assert pick["signal_day"] == DAYS[2]
    assert pick["scores"] == {A: 20, B: -20} and pick["targets"] == {A: 100}
    ma = simulate(study([part("ma")], start=DAYS[2]), h)["decisions"][0]
    assert ma["scores"][A] == pytest.approx(100 * (11 / 10.5 - 1))


def test_correlations_use_returns_and_exclude_opening_cash_and_flat_series():
    days = [date(2024, 1, 1) + timedelta(days=i) for i in range(21)]

    def moves(sign):
        values = [D(10)]
        for i in range(20):
            values.append(values[-1] * (1 + sign * D("0.2") * (-1) ** i))
        return [round(v, 5) for v in values]

    h = Offline(
        prices(A, moves(1), days=days),
        prices(B, moves(-1), days=days),
        prices(C, moves(0), days=days),
        previous=(10, 10, 10),
    )
    cfg = study(
        [
            part(name="甲", weight=40),
            part(symbols=(B,), name="乙", weight=40),
            part(symbols=(C,), name="丙", weight=20),
        ],
        start=days[0],
        end=days[-1],
    )
    matrix = simulate(cfg, h)["correlations"]
    assert matrix == [[1, -1, None], [-1, 1, None], [None, None, None]]
    assert simulate(cfg.model_copy(update={"end": days[-2]}), h)["correlations"] == [[None] * 3] * 3


def test_zero_after_sell_costs_is_a_rejected_calculation():
    h = Offline(prices(A, [9, 10, 9, 8, 8], opens=[9, 10, 10, 8, 8]))
    with pytest.raises(Problem, match="无剩余资产"):
        simulate(study([part("ma")], start=DAYS[2], capital=1800, min_fee=800), h)


@pytest.mark.parametrize("row", ["0", "-1", "0.001"])
def test_invalid_part_weights_and_market_price_precision(row):
    with pytest.raises(ValidationError):
        part(weight=row)
    with pytest.raises(ValidationError):
        Allocation(symbol=A, weight=row)
    with pytest.raises(ValidationError):
        Bar(day=DAYS[0], open="0.0001", close=1)


def test_opening_lot_drift_and_cash_are_distinct_from_close_and_later_changes():
    h = Offline(
        prices(A, [133, 135, 132, 132, 130], opens=[132.90, 135, 132, 132, 130]),
        prices(B, [1] * 5),
        previous=(132.90, 1),
    )
    cfg = study(
        [part(targets=[Allocation(symbol=A, weight=25), Allocation(symbol=B, weight=75)])],
        capital=100000,
        fee_bps=2,
        min_fee=5,
        slippage_bps=2,
    )
    op = simulate(cfg, h)["opening"]
    first = op["positions"][0]
    assert first["symbol"] == A and first["price"] == D("132.90")
    assert first["filled_pct"] == 13.29 and first["target_pct"] == 25 and first["gap"] == -11.71
    assert first["quantity"] == 100 and first["gross"] == 13290
    assert not op["planned_cash"]
    assert op["cash"] + sum(p["gross"] + p["cost"] for p in op["positions"]) == 100000


def test_unfilled_momentum_seats_retain_intentional_cash():
    h = Offline(prices(A, [10, 11, 12, 12, 12]), prices(B, [10, 10, 9, 9, 9]))
    cfg = study([part("momentum", (A, B), top=2)], start=DAYS[3], capital=12500)
    op = simulate(cfg, h)["opening"]
    assert (
        op["planned_cash"] == 6250 and op["cash"] == 6500 and op["positions"][0]["filled_pct"] == 48
    )


def test_history_window_suggests_an_explicit_intersection_after_warmup():
    h = Offline(prices(A, [10] * 9), prices(B, [10] * 7, days=DAYS[2:]))
    cfg = study([part("momentum", (A, B))], start=date(2008, 1, 1), end=DAYS[7])
    with pytest.raises(Coverage) as e:
        simulate(cfg, h)
    dates = e.value.dates
    assert dates == {"start": DAYS[5], "end": DAYS[7]}
    assert cfg.start.year == 2008
    assert simulate(cfg.model_copy(update=dates), h)["sessions"] == 3
    with pytest.raises(Coverage) as e:
        simulate(study([part("ma", lookback=9)]), h)
    assert e.value.dates is None


def test_weekly_day_and_empty_calendar():
    h = Offline(prices(A, [10] * 8), previous=(10,))
    run = simulate(study([part("rebalance", frequency="weekly")], end=DAYS[7]), h)
    assert [r["day"] for r in run["decisions"]] == [DAYS[0], DAYS[5]]
    with pytest.raises(Coverage, match="两个交易日"):
        simulate(study(start=DAYS[4] + timedelta(days=1), end=DAYS[4] + timedelta(days=2)), h)


def test_commission_cannot_overdraw_simulated_cash():
    h = Offline(prices(A, [9, 10, 9, 8, 8], opens=[9, 10, 10, 8, 8]))
    with pytest.raises(Problem, match="成本超过"):
        simulate(study([part("ma")], start=DAYS[2], capital=1801, min_fee=801), h)


def test_prior_close_required_and_opening_gaps_cannot_resize_legacy_orders():
    cfg = study(buy_gap_pct=2)
    with pytest.raises(Coverage) as missing:
        simulate(cfg, Offline(prices(A, [10] * 5)))
    assert missing.value.dates["start"] == DAYS[1]

    def run(first):
        return simulate(
            cfg, Offline(prices(A, [10] * 5, opens=[first, 10, 10, 10, 10]), previous=(10,))
        )

    regular = run(10)["trades"][0]
    cheap = run(9)["trades"][0]
    assert regular["quantity"] == cheap["quantity"] == 900
    assert regular["gross"] == 9000 and cheap["gross"] == 8100
    assert cheap["placed"] == cheap["signal_day"] < cheap["day"] and cheap["limit"] == D("10.20")
    costly = run(10.21)
    assert not costly["trades"] and costly["unfilled"][0]["qty"] == 900
    assert costly["unfilled"][0]["reason"] == "超过买入限价"
    assert costly["unfilled"][0]["opening"] == D("10.21")
    assert "sizing" not in costly["unfilled"][0]
    assert costly["stats"]["cash"] == 10000


def test_same_auction_cannot_reuse_a_cheaper_fill_or_cancelled_order_reserve():
    cfg = study([part("rebalance", (A, B))], buy_gap_pct=2, end=DAYS[2])
    for opening in (9, 10, 10.48):
        # Equal gaps use ascending ticker; B (159915) reserves first.
        h = Offline(
            prices(A, [10] * 5), prices(B, [10] * 5, opens=[opening] * 5), previous=(10, 10)
        )
        r = simulate(cfg, h)
        assert next(t for t in r["trades"] if t["symbol"] == A)["quantity"] == 400
        assert all(t["cash"] >= 0 and t["placed"] < t["day"] for t in r["trades"])


def test_legacy_pending_buy_at_end_is_visible_and_never_credited():
    h = Offline(prices(A, [10, 11, 12, 12, 12]), prices(B, [10, 9, 8, 8, 8]), previous=(10, 10))
    cfg = study([part("band", (A, B), band_pct=10)], capital=120000, end=DAYS[3])
    r = simulate(cfg, h)
    assert r["stats"]["cash"] == 12000
    assert r["unfilled"][-1]["reason"] == "期末待执行"
    assert r["trades"][-1]["side"] == "sell"
    assert r["curve"] == simulate(cfg.model_copy(update={"end": DAYS[4]}), h)["curve"][:-1]


def test_threshold_scope_distinguishes_small_drifts_and_keeps_initial_entry():
    h = Offline(
        prices(A, [10, 11, 12, 12, 12]),
        prices(B, [10] * 5),
        prices(C, [10] * 5),
        previous=(10, 10, 10),
    )
    targets = [Allocation(symbol=k, weight=w) for k, w in [(A, 50), (B, 25), (C, 25)]]

    def replay(scope):
        p = part("band", band_scope=scope, targets=targets, band_pct=3)
        return simulate(study([p], capital=100000), h)

    one = replay("asset")
    group = replay("all")
    assert len(one["trades"]) == 4
    assert len(group["trades"]) == 6
    assert {t["symbol"] for t in one["trades"][:3]} == {A, B, C}
    assert one["trades"][-1]["side"] == "sell" and one["trades"][-1]["symbol"] == A
    assert set(one["decisions"][-1]["retained"]) == {B, C}
    assert "retained" not in group["decisions"][-1]
    with pytest.raises(ValidationError, match="仅阈值"):
        part("hold", band_scope="asset")
