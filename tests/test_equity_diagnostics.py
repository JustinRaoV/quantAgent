"""Ex-post statistics must have their own clock, never a back door into signals."""

from datetime import date
from decimal import Decimal as D

import numpy as np
import pytest

from quantagent.db import Problem
from quantagent.equity.archive import LISTED, NO_PRINT, UNCERTAIN
from quantagent.equity.diagnostics import correlate, diagnose, returns
from quantagent.equity.signals import section
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import WINDOW
from tests.equity_seed import CODES, ETF, sample
from tests.test_equity import START, mandate, pick, retire


def test_spearman_ties_quintiles_and_minimum_denominator():
    x = np.array([9, 3, 5, 0, 6, 1, 4, 8, 2, 7])
    assert correlate(x, x**3) == dict(ic=1, means=[0.5, 17.5, 94.5, 279.5, 620.5], counts=[2] * 5)
    assert correlate(x, -x)["ic"] == -1
    assert correlate(x, x * 0)["ic"] is None
    assert correlate(x * 0, x) == dict(
        ic=None, means=[None, None, 4.5, None, None], counts=[0, 0, 10, 0, 0]
    )
    assert correlate(x[:4], x[:4])["ic"] is None
    assert correlate(x[:0], x[:0])["counts"] == [0] * 5
    # Missing observations never move a surviving name to another group.
    out = x.astype(float)
    out[x < 2] = np.nan
    row = correlate(x, out)
    assert row["counts"] == [0, 2, 2, 2, 2] and row["ic"] == 1
    ties = np.array([3, 3, 4, 4, 5, 5])
    assert correlate(ties, -ties)["ic"] == -1


def test_future_effects_start_at_executable_open_and_stop_at_next_signal_close():
    m = sample()
    i = m.dates.index(START)
    m.opening[i, 0] = 101000
    m.close[i, 0] = 106000
    m.change[i, 0] = 0.5  # pre-open return must not enter the measurement
    m.change[i + 1, 0] = -0.07
    m.change[i + 2, 0] = 0.9
    m.opening[i, 1] = 102100
    m.opening[i, 2] = m.upper[i, 2] = 101000
    m.flags[i, 3] = LISTED | NO_PRINT
    m.actions[i][4] = dict(split=2)
    m.lower[i, 5] = 0
    m.flags[i, 6] |= UNCERTAIN
    m.flags[i + 1, 7] |= UNCERTAIN
    m.flags[i + 2, 8] |= UNCERTAIN
    m.opening[i, 9] = 102000
    m.close[i, 9] = 103000
    m.opening[i, 10] = m.lower[i, 10]
    value, blocked = returns(m, np.arange(ETF), i, i + 1, D("2.00"))
    assert blocked == 5
    assert value[0] == pytest.approx((106 / 101 * 0.93 - 1) * 100)
    assert value[1:6].tolist() == [0] * 5
    assert np.isnan(value[6:8]).all()
    assert value[8] == 0
    assert value[9] == pytest.approx((103 / 102 - 1) * 100)
    assert value[10] == pytest.approx((100 / 90 - 1) * 100)


def test_diagnostics_keep_retirement_cash_and_merger_waiting_days():
    m = sample()
    i = m.dates.index(START)
    retire(m, 0, i + 1)
    retire(m, 1, i + 1)
    m.assets[1]["conversion"] = dict(
        successor=CODES[2], available=str(m.dates[i + 3]), received="2", units="1"
    )
    m.close[i + 3, 2] = 45000
    m.change[i + 3, 2] = -0.12  # already included in the delivery mark
    m.change[i + 4, 2] = 0.2

    def result(step):
        return returns(m, np.array([0, 1]), i, i + step, D(2))[0]

    assert result(1).tolist() == [-100, 0]
    assert result(3) == pytest.approx([-100, -10])
    assert result(4) == pytest.approx([-100, 8])
    m.flags[i + 4, 2] |= UNCERTAIN
    assert np.isnan(result(4)[1])


def test_two_independent_clocks_and_no_unfinished_interval(monkeypatch):
    m = sample(flat=False)
    study = mandate(pick("momentum20"), [(ETF, 30)])
    i = m.dates.index(START)
    baseline = simulate(study, m)
    report = diagnose(study, m)
    assert len(report["periods"]) == 3
    first = report["periods"][0]
    assert first["signal"] == m.dates[i - 1] and first["entry"] == START
    assert first["end"] == date(2023, 7, 31)
    assert first["size"] == baseline["cycles"][0]["screen"]["eligible"]
    # The next signal close and all earlier outcomes are fixed on Aug 1.
    assert diagnose(study.model_copy(update={"end": date(2023, 8, 2)}), m)["periods"] == [first]
    # Ex-post measurements deliberately react to future returns. No decision may.
    m.change[i + 2, :ETF] = np.arange(ETF) / 10 - 0.6
    assert diagnose(study, m)["periods"][0]["tests"] != first["tests"]

    def forbid(*args, **kwargs):
        pytest.fail("trading code evaluated forward-return analytics")

    monkeypatch.setattr("quantagent.equity.diagnostics.returns", forbid)
    rerun = simulate(study, m)
    assert rerun["cycles"][0] == baseline["cycles"][0]
    assert rerun["orders"][0] == baseline["orders"][0]


def test_missing_ic_is_never_imputed_zero_or_counted_as_negative():
    m = sample(flat=False)
    i = m.dates.index(START)
    m.flags[i, :ETF] = LISTED | NO_PRINT
    report = diagnose(mandate(pick()), m)
    row = report["periods"][0]
    assert row["blocked"] == row["size"] and row["missing"] == 0
    assert row["tests"]["composite"]["ic"] is None
    valid = [x["tests"]["composite"]["ic"] for x in report["periods"][1:]]
    stats = report["summary"]["composite"]
    assert stats["pairs"] == 3 and stats["valid"] == 2
    assert stats["ic"] == pytest.approx(np.mean(valid), abs=1e-6)
    assert stats["positive"] == sum(x > 0 for x in valid) * 50


@pytest.mark.parametrize("key", list(WINDOW))
def test_every_factor_honors_the_declared_direction(key):
    m = sample(flat=False)
    m.amount[:, 0:ETF] = np.arange(ETF) * 1000 + 1000
    study = mandate(pick(key))
    i = m.dates.index(START) - 1
    cut = section(m, i, study)
    reverse = mandate(pick(factors=[dict(field=key, direction="low", weight=1)]))
    inverted = section(m, i, reverse)
    np.testing.assert_allclose(cut.score + inverted.score, 100)
    assert np.all(np.diff(cut.raw[key][cut.order]) <= 0)
    a = diagnose(study, m)["summary"]
    b = diagnose(reverse, m)["summary"]
    assert a["composite"] == a[key]
    assert a[key]["ic"] == pytest.approx(-b[key]["ic"])


def test_fixed_once_insufficient_and_early_periods_are_rejected():
    m = sample()
    for spec in (
        mandate(),
        mandate(pick(), frequency="once"),
        mandate(pick(), end=date(2023, 7, 11)),
    ):
        with pytest.raises(Problem, match="两期"):
            diagnose(spec, m)
    with pytest.raises(Problem, match="不足"):
        section(m, 120, mandate(pick("momentum252_21")))


def test_retirement_audit_is_posthoc_only_counts_unique_names_over_completed_periods():
    m = sample()
    i = m.dates.index(START)
    study = mandate(pick(), end="2023-09-01")
    at = m.dates.index(date(2023, 8, 1))
    m.change[i - 1, 1] = 0.1
    m.change[at - 1, 1] = 0.2
    ranks = section(m, i - 1, study)
    retire(m, 1, at + 6)
    retire(m, 3, m.dates.index(study.end) + 1)
    result = diagnose(study, m)
    u = result["universe"]
    assert u["ranked"] == ETF and len(u["departed"]) == 1
    assert u["departed"][0] == dict(
        symbol=CODES[1],
        entry=START,
        signal=m.dates[i - 1],
        converted=False,
        exit=m.meta["dates"][at + 6],
        appearances=2,
        best=1,
    )
    np.testing.assert_array_equal(ranks.order, section(m, i - 1, study).order)
    earlier = study.model_copy(update={"end": m.dates[at + 5]})
    assert not diagnose(earlier, m)["universe"]["departed"]
    assert result["periods"][0] == diagnose(earlier, m)["periods"][0]
