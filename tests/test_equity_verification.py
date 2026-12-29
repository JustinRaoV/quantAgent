"""The user-facing date truncation must catch future-dependent defects."""

from datetime import date

import pytest

from quantagent.db import Problem
from quantagent.equity.simulation import simulate
from quantagent.equity.verification import partition, past_only, validate_prefix
from tests.equity_seed import CODES, ETF, sample
from tests.test_equity import START, mandate, pick, retire


def test_past_only_removes_prices_events_and_future_retirements():
    m = sample()
    i = m.dates.index(START)
    m.actions[i + 1][2] = dict(cash=".1", pay="2023-07-12")
    m.actions[i + 3][3] = dict(cash=".7", pay="2023-07-14")
    retire(m, 1, i + 3)
    past = past_only(m, i + 2)
    assert past.dates[-1] == m.dates[i + 2]
    assert set(past.actions) == {i + 1}
    assert "exit" not in past.assets[1] and past.summary["delisted"] == 0
    assert past.flags.shape == past.opening.shape == past.change.shape == (i + 3, len(CODES))
    with pytest.raises(IndexError):
        _ = past.close[i + 3, 0]
    assert m.assets[1]["exit"] and len(m.actions) == 2


def test_early_and_late_independent_cash_with_a_deferred_trade_on_the_cutoff():
    m = sample()
    i = m.dates.index(START)
    j = m.dates.index(date(2023, 8, 1))
    m.change[i - 1, 1] = 0.1
    m.change[j - 1, 3] = 0.2
    m.actions[i + 2][1] = dict(cash=".1", pay="2023-08-14")
    cfg = mandate(pick(count=1), [(ETF, 20)], benchmark=CODES[ETF])
    data = partition(cfg, m, m.dates[j])
    assert data["ok"] and all(v["ok"] for v in data["checks"].values())
    assert data["through"] == m.dates[j]
    assert data["checks"]["signals"]["count"] == 2
    assert data["checks"]["events"]["count"] == 1
    assert data["early"]["stats"]["pending"] > 0
    assert data["later"]["stats"]["initial"] == cfg.capital
    assert data["later"]["stats"]["pending"] == 0
    assert data["later"]["start"] == m.dates[j + 1]
    for day in (START, cfg.end):
        with pytest.raises(Problem, match="交易日"):
            partition(cfg, m, day)


def test_a_future_dependent_decision_or_receipt_fails_the_comparison():
    m = sample(flat=False)
    s = mandate(pick(), [(ETF, 20)], frequency="weekly")
    full = simulate(s, m)
    early = simulate(s.model_copy(update=dict(end=date(2023, 9, 29))), m)
    assert all(x["ok"] for x in validate_prefix(full, early).values())
    # Simulate a faulty full run using a later close to size an order.
    full["orders"][0]["quantity"] += 100
    full["cycles"][1]["screen"]["rows"][0]["score"] += 10
    full["curve"][5]["value"] += 1
    full["events"].append(dict(day=full["start"], kind="unmatched"))
    checks = validate_prefix(full, early)
    assert not any(x["ok"] for x in checks.values())
    assert checks["signals"]["first"] == early["cycles"][1]["signal"]
    assert checks["curve"]["first"] == early["curve"][5]["day"]
    assert checks["orders"]["first"] == early["orders"][0]["day"]


def test_later_fixed_stock_can_no_longer_be_bought_without_rewriting_first_segment():
    m = sample()
    i = m.dates.index(START)
    retire(m, 0, i + 3)
    result = partition(mandate(), m, m.dates[i + 12])
    assert result["ok"] and result["later"] is None
    assert "已退市" in result["issue"]


def test_portfolio_detects_changed_limit_in_one_member_even_if_total_nav_does_not_move(monkeypatch):
    from quantagent.equity import portfolio
    from tests.test_equity_portfolio import basket

    m = sample()
    s = basket()

    def leaky(part, tape):
        receipt = simulate(part, tape)
        if tape is m and part.name == "股基":
            receipt["orders"][0]["limit"] += 1
        return receipt

    monkeypatch.setattr(portfolio, "simulate", leaky)
    report = partition(s, m, date(2023, 8, 25))
    assert not report["ok"] and report["checks"]["curve"]["ok"]
    assert report["members"]["因子"]["orders"]["ok"]
    assert report["members"]["股基"]["orders"]["first"] == START
