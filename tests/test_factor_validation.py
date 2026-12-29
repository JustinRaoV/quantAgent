"""Dated neutralization, selection invariants and cash-continuous refits."""

import json
from datetime import date, timedelta
from types import SimpleNamespace

import numpy as np
import pytest
from pydantic import ValidationError

from quantagent.db import Problem, dump
from quantagent.equity.census import (
    FIELDS,
    IC,
    NAMES,
    SPREAD,
    TOTAL,
    WIDTH,
    Design,
    Panel,
    observe,
    rank01,
    rho,
    scores,
)
from quantagent.equity.diagnostics import returns
from quantagent.equity.experiments import MAIN, key_for, phases, refits, ticket
from quantagent.equity.inference import adjust, allocate, bootstrap, long_only, train
from quantagent.equity.neutral import Controls, archive, codes_at, edition, industry, robust
from quantagent.equity.signals import choose, percentiles
from quantagent.equity.simulation import simulate
from quantagent.equity.trials import slot_for
from quantagent.equity.verification import past_only, validate_prefix
from tests.equity_seed import sample
from tests.test_equity import mandate, pick


@pytest.mark.parametrize(
    "changes",
    [
        {"start": "2015-12-01"},
        {"start": "2017-12-02"},
        {"start": "2018-01-01"},
        {"validation": "2020-03-01"},
        {"holdout": "2021-01-01"},
        {"holdout": "2026-01-01"},
        {"end": "2025-03-29"},
        {"boards": ["深市主板", "深市主板"]},
        {"candidates": ["pe_core", "pe_core"]},
        {"reference": [dict(field="market_cap", weight=1, direction="low")]},
        {"min_fee": 0.005},
        {"stock_count": 1},
        {"correlation": 0.995},
        {"coverage": 0},
        {"stock_pct": 101},
        {"capital": True},
        {"min_ic": float("inf")},
        {"control": "latest"},
        {"seen": True},
    ],
)
def test_invalid_design(changes):
    with pytest.raises(ValidationError):
        Design(**changes)


def test_canonical_key_survives_http_decimal_format_and_reference_order():
    tape = sample()
    for d, slot in [(Design(), "all"), (MAIN, "main"), (Design(control="industry"), "custom")]:
        v = json.loads(dump(d.model_dump()))
        v["boards"].reverse()
        v["fee_bps"] = 2.0
        v["reference"][0]["weight"] = "25.00"
        copy = Design(**v)
        assert slot_for(copy) == slot
        assert key_for(tape, copy) == key_for(tape, d)
        assert key_for(tape, copy.model_copy(update={"capital": 120000})) != key_for(tape, d)
    assert Design(candidates=["volatility60", "momentum60"]).candidates == [
        "momentum60",
        "volatility60",
    ]


def test_no_future_industry_for_signal_or_alias():
    releases, snapshots = archive()
    assert len(releases) >= 32
    for i, stamp in enumerate(releases):
        day = date.fromisoformat(stamp)
        if i:
            assert edition(day)[0]["issued"] == releases[i - 1]
        else:
            with pytest.raises(Problem):
                edition(day)
        public, keys, groups = edition(day + timedelta(days=1))
        assert public["issued"] == stamp and public["age"] == 1
        assert len(groups) == public["members"] == len(np.unique(keys))
        assert len(public["sha"]) == 64
        assert np.all((groups > 0) & (groups < 100))
        _, values = industry(day + timedelta(days=1), np.array([0, *keys, 999999]))
        assert values[1:-1].tolist() == groups.tolist() and values[[0, -1]].tolist() == [0, 0]
    with pytest.raises(Problem, match="超过三年"):
        edition(date.fromisoformat(snapshots[-1][0]["issued"]) + timedelta(days=1100))
    m = sample()
    m.aliases[0] = (100, "001999.SZ")
    assert codes_at(m, 99)[0] == 1999 and codes_at(m, 100)[0] == 1 and m.numbers[0] == 1


def test_partial_regression_is_dense_ols_and_discards_unknown_sparse_or_missing_exposure():
    rng = np.random.default_rng(1)
    groups = np.repeat([1, 15, 30, 0, 99], [10, 25, 12, 4, 4])
    cap = rng.lognormal(4, 1, len(groups))
    values = rng.normal(0, 1, len(groups)) + groups * 0.3 + 2 * np.log(cap)
    values[2], values[22], cap[1] = 1e8, np.nan, 0
    result = Controls("industry_size", groups, cap).transform(values, "pb")
    valid = np.ones(len(values), bool)
    valid[[1, 22]] = False
    valid[-8:] = False
    assert np.array_equal(np.isfinite(result), valid)
    x = np.column_stack([np.log(cap[valid])] + [(groups[valid] == k) for k in (1, 15, 30)])
    raw = robust(values[valid])
    residual = raw - x @ np.linalg.lstsq(x, raw, rcond=None)[0]
    np.testing.assert_allclose(result[valid], residual / residual.std(), atol=5e-9)
    np.testing.assert_allclose(x.T @ result[valid], 0, atol=1e-8)
    assert np.isnan(Controls("size", cap=cap).transform(values, "market_cap")).all()
    assert np.isnan(
        Controls("industry", groups).transform(groups.astype(float), "momentum20")
    ).all()
    assert Controls("none").transform(values, "pb") is values
    with pytest.raises(Problem, match="市值"):
        Controls("size").transform(values, "pe_ttm")
    with pytest.raises(ValidationError, match="自身"):
        pick("market_cap", neutralize="industry_size")
    # Size and industry restrictions apply to scoring. A raw cap bound remains valid.
    assert pick("pb", neutralize="size", bounds=[dict(field="market_cap", minimum=60)]).by_size


def test_sector_limit_survives_buffer_and_keeps_unfillable_slots_as_cash():
    cut = SimpleNamespace(
        order=np.arange(6), picks=np.arange(101, 107), groups=np.array([1, 1, 1, 2, 2, 3])
    )
    spec = pick(count=4, max_per_industry=1, buffer=1)
    assert choose(cut, spec, set()) == ([0, 3, 5], [])
    assert choose(cut, spec, {102, 103, 105, 106}) == ([1, 4, 5], [1, 4])
    assert choose(cut, pick(count=2), {106}) == ([0, 1], [])


def test_midrank_ic_and_infeasible_auction_do_not_delete_unlucky_names():
    x = np.repeat(np.arange(60, dtype=float), 2)
    np.testing.assert_allclose(rank01(x) * 100, percentiles(x, True))
    assert rho(x, x) == pytest.approx(1)
    assert rho(x, -x) == pytest.approx(-1)
    assert np.isnan(rho(x, np.ones_like(x)))
    assert np.isnan(rho(x[:99], x[:99]))
    ranks = scores(np.vstack([x, x]))
    assert ranks[0, 0] < ranks[0, -1] and ranks[1, 0] > ranks[1, -1]
    got, hold = observe(
        ranks,
        ranks,
        np.arange(len(x)),
        np.zeros_like(x),
        np.zeros(len(x), bool),
        np.ones(len(x), bool),
        None,
    )
    assert np.isnan(got[:, IC]).all() and (got[:, SPREAD] == 0).all()
    assert len(hold[0]) == 24
    t = sample()
    i = 800
    t.opening[i, 0] = int(t.opening[i, 0] * 1.03)
    t.flags[i + 1 :, 1] = 0
    returns_, enter = returns(t, np.array([0, 1, 2]), i, i + 3, 2, entries=True)
    assert enter.tolist() == [False, True, True]
    assert returns_.tolist() == [0, -100, 0]


def test_multiple_comparisons_preserve_untestable_slots_and_dependence_sensitivity():
    p = np.array([0.04, 0.002, np.nan, 0.025, 0.95])
    expected = np.array([0.04 * 5 / 3, 0.01, np.nan, 0.0625, 1])
    np.testing.assert_allclose(adjust(p), expected, equal_nan=True)
    np.testing.assert_allclose(
        adjust(p, arbitrary=True),
        np.minimum(1, expected * sum(1 / i for i in range(1, 6))),
        equal_nan=True,
    )
    values = np.linspace(-0.06, 0.23, 35)
    values[9] = np.nan
    x = np.column_stack([values, -values, np.ones_like(values), np.full(35, np.nan)])
    result = bootstrap(x, seed=89, draws=1024, block=3)
    np.testing.assert_equal(result, bootstrap(x, seed=89, draws=1024, block=3))
    np.testing.assert_allclose(result[0, :2], -result[1, [1, 0]])
    assert result[0, 2] == result[1, 2] and result[0, 2] > 0
    assert result[0, 4] >= result[0, 3] >= result[0, 2]
    assert np.isnan(result[2:]).all()


def panel():
    months = [(y, k) for y in range(2016, 2027) for k in range(1, 13)][1:-1]
    rows = [dict(entry=f"{y}-{m:02d}-01", end=f"{y}-{m:02d}-28", pool=140) for y, m in months]
    f = len(FIELDS)
    x = np.zeros((len(rows), f, WIDTH))
    x[:, :, NAMES] = x[:, :, TOTAL] = 140
    x[:, :, IC] = -0.01
    x[:, :, SPREAD] = 0.6
    c = np.tile(np.eye(f), (len(rows), 1, 1))
    for col, name in enumerate(
        ["dividend365", "pe_ttm", "pe_core", "volatility60", "cash_margin", "q_core_yoy"]
    ):
        idx = FIELDS.index(name)
        x[:, idx, IC] = 0.09 - col * 0.008 + np.sin(np.arange(len(rows)) * 0.5 + col) * 0.02
    a, b = map(FIELDS.index, ("pe_core", "pe_ttm"))
    c[:, a, b] = c[:, b, a] = -0.9
    return Panel(rows, x.copy(), x, c)


def test_training_never_uses_purged_month_or_future_validation_and_out_of_sample_data():
    s = panel()
    d = Design()
    split = phases(s, d)
    assert [len(v.periods) for v in split.values()] == [58, 35, 35]
    assert split["train"].periods[-1]["end"][:7] == "2020-11"
    assert split["validation"].periods[-1]["end"][:7] == "2023-11"
    fit = train(split["train"], d)
    assert fit["reasons"]["pe_core"] == dict(reason="related", peer="pe_ttm", correlation=-0.9)
    assert fit["fields"] == ["dividend365", "pe_ttm", "volatility60", "cash_margin", "q_core_yoy"]
    s.adjusted[58:] = -100
    s.correlations[58:] = 1
    assert train(s.prior(d.validation), d) == fit
    small = Design(candidates=["pb", "market_cap", "q_core_yoy"])
    low = train(s.prior(d.validation), small)
    assert low["fields"] == ["q_core_yoy"] and low["fallback"]
    assert ticket("selected_shrunk", d, low, d.validation, date(2023, 11, 30)) is None
    assert (
        ticket("fixed_neutral", Design(control="none"), fit, d.validation, date(2023, 11, 30))
        is None
    )
    assert (
        ticket("mixed_shrunk", Design(stock_pct=100), fit, d.validation, date(2023, 11, 30)) is None
    )


@pytest.mark.parametrize("n", range(2, 9))
def test_long_only_optimizer_is_capped_normalized_and_uses_a_shrunk_prior(n):
    cov = np.diag(np.linspace(0.01, 0.02, n))
    mu = np.linspace(0.03, 0.04, n)
    actual = long_only(mu, cov)
    assert np.isclose(sum(actual), 1)
    assert min(actual) >= 0.5 / n - 1e-10 and max(actual) <= max(0.35, 1 / n) + 1e-10
    if n >= 4:
        q = np.linalg.solve(cov, mu)
        np.testing.assert_allclose(actual, (q / q.sum() + 1 / n) / 2)
    assert round(sum(allocate(actual)), 2) == 100
    mu[-1] = 1e6
    concentrated = long_only(mu, cov)
    assert np.isclose(sum(concentrated), 1) and max(concentrated) <= max(0.35, 1 / n) + 1e-10
    assert len(allocate(concentrated)) == n


def test_refit_uses_one_continuous_ledger_and_never_pulls_next_year_into_prior_signals():
    tape = sample(flat=False)
    start = date(2022, 7, 1)
    d = mandate(pick(), start=start, end=date(2023, 3, 31))
    weights = {
        2022: pick().factors,
        2023: pick(factors=[dict(field="momentum20", direction="low", weight=1)]).factors,
    }
    result = simulate(d, tape, yearly=weights)
    old = simulate(d, tape)
    cutoff = date(2022, 12, 30)
    early = simulate(
        d.model_copy(update=dict(end=cutoff)),
        past_only(tape, tape.before_or_on(cutoff)),
        yearly={2022: weights[2022]},
    )
    assert all(row["ok"] for row in validate_prefix(result, early).values())
    assert all(row["ok"] for row in validate_prefix(old, early).values())
    january = result["cycles"][6]
    assert january["prior"] and january["nav"] == early["curve"][-1]["value"]
    assert old["run_id"] != result["run_id"]
    assert old["cycles"][6]["targets"] != january["targets"]
    with pytest.raises(Problem, match="本年"):
        simulate(d, tape, yearly={2022: weights[2022]})
    with pytest.raises(Problem, match="隔离"):
        refits(Design(), [dict(year=2024, through="2023-12-01")], "selected_equal")


def test_mainboard_value_weighted_breaks_are_set_before_return_availability():
    from quantagent.equity.census import value_spread

    # 100 main-board names set breakpoints. Another board changes the return, never the bins.
    x = np.r_[np.arange(100), np.full(20, 100.0)]
    main = np.arange(120) < 100
    cap = np.ones(120)
    ret = np.zeros(120)
    ret[:20] = -1
    ret[80:100] = 3
    ret[100:] = 5
    cap[100:] = 2
    assert value_spread(x, cap, main, ret) == pytest.approx(1 + (20 * 3 + 40 * 5) / 60)
    ret[80:90] = np.nan
    assert value_spread(x, cap, main, ret) == pytest.approx(1 + (10 * 3 + 40 * 5) / 50)
    assert np.isnan(value_spread(x, cap, main & (x > 0), ret))
    assert np.isnan(value_spread(np.ones(120), cap, main, ret))
