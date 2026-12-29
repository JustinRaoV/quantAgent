"""Accounting identities, time ordering, and use of exactly one scoring universe."""

from datetime import date

import numpy as np
import pytest
from pydantic import ValidationError

from quantagent.db import Problem
from quantagent.equity.archive import TRADED
from quantagent.equity.asof import stamp
from quantagent.equity.diagnostics import diagnose
from quantagent.equity.fundamentals import CATALOG, FINANCIAL, WINDOW, asof, calculate
from quantagent.equity.portfolio import compose
from quantagent.equity.research import correlation, distribution, profile, proof
from quantagent.equity.service import Evidence, Profile
from quantagent.equity.signals import rank, section
from quantagent.equity.simulation import simulate
from quantagent.equity.spec import Basket, Bound
from quantagent.equity.verification import partition, past_only
from quantagent.equity.vintages import CAPITAL, NOTICE
from tests.equity_seed import CODES, ETF, sample
from tests.financial_seed import attach, observations
from tests.test_equity import mandate, pick

FRIDAY = date(2023, 7, 7)
MONDAY = date(2023, 7, 10)


def view(m, day, j=0, **kw):
    return asof(m, m.dates.index(day), [j], **kw)


def examine(m, day, k="pe_ttm", symbol=CODES[0], **kw):
    return proof(Evidence(fingerprint=m.fingerprint, signal=day, field=k, symbol=symbol, **kw), m)


def test_catalog_and_independent_ledger_check_every_fundamental():
    # Stock 0, 2023Q1. Net profit TTM = 210k + 800k - 200k.
    m = attach(sample())
    v = view(m, FRIDAY)
    assert v.total("parent")[0] == pytest.approx(810000)
    x = {
        "pe_ttm": 10 / 0.81,
        "pe_core": 10 / 0.648,
        "pb": 10 / 6.4,
        "ps_ttm": 10 / 6.48,
        "pcf_ttm": 10 / 0.81,
        "market_cap": 0.1,
        "roe_ttm": 81 / 6.2,
        "core_roe": 64.8 / 6.2,
        "roe": 12.4,
        "gross_margin": 45,
        "net_margin": 12,
        "op_margin": 18,
        "parent_margin": 12.5,
        "core_margin": 10,
        "roa_ytd": 5.4,
        "asset_turn": 0.2,
        "roe_stability": np.std([81 / 6.2, 77 / 5.8, 73 / 5.4], ddof=1),
        **{k + "_cagr3": 100 * ((81 / 69) ** (1 / 3) - 1) for k in ("sales", "profit", "core")},
        "eps": 0.21,
        "sales_cost": 1,
        "admin_cost": 1,
        "finance_cost": -3,
        "sales_yoy": 5,
        "profit_yoy": 5,
        "core_yoy": 5,
        "cash_yoy": 5,
        "sales_ttm_yoy": 400 / 77,
        "profit_ttm_yoy": 400 / 77,
        "core_ttm_yoy": 400 / 77,
        "q_sales_yoy": 5,
        "q_profit_yoy": 5,
        "q_core_yoy": 5,
        "sales_acceleration": 5 - 100 / 19,
        "roe_change": 0.4,
        "margin_change": 0.4,
        "cash_conversion": 100,
        "cash_margin": 12.5,
        "collection": 100,
        "core_share": 80,
        "accrual_equity": 0,
        "profitable_quarters": 100,
        "debt": 20,
        "debt_change": 0,
        "current": 2,
        "quick": 1,
        "cash_debt": 10,
        "short_debt": 40,
        "current_assets": 45,
    }
    assert len(CATALOG) == 60 and FINANCIAL == set(x) and set(CATALOG) == set(WINDOW) | set(x)
    for k, expected in x.items():
        assert len(CATALOG[k]) == 8 and CATALOG[k][1] in {"low", "high"}
        assert calculate(v, k)[0] == pytest.approx(expected), k
        answer = examine(m, FRIDAY, k)
        assert answer["reason"] is None
        assert answer["value"] == pytest.approx(expected, abs=1e-7), k
        for period in answer["periods"]:
            for version in period["versions"]:
                assert version["known"] < str(FRIDAY)
                assert (
                    version["published"] <= version["known"] < version["effective"] <= str(FRIDAY)
                )


@pytest.mark.parametrize(
    "day,period,q,total",
    [
        ("2023-04-12", 20220930, 0.20, 0.79),  # no same-day report
        ("2023-04-13", 20221231, 0.20, 0.8),
        ("2023-04-25", 20221231, 0.20, 0.8),
        ("2023-04-26", 20230331, 0.21, 0.81),
        ("2023-08-22", 20230630, 0.21, 0.92),  # revised prior year
        ("2023-10-23", 20230930, 0.21, 0.93),
        ("2024-04-15", 20231231, 0.21, 0.84),
    ],
)
def test_quarter_bridge_at_disclosure_boundaries(day, period, q, total):
    v = view(attach(), date.fromisoformat(day))
    assert v.value("period")[0] == period
    assert v.single("parent")[0] == pytest.approx(q * 1e6)
    assert v.total("parent")[0] == pytest.approx(total * 1e6)


def test_friday_amendment_changes_comparative_only_on_monday():
    m = attach(sample())
    a, b = examine(m, FRIDAY), examine(m, MONDAY)
    assert a["value"] == pytest.approx(10 / 0.81)
    assert b["value"] == pytest.approx(10 / 0.91)
    assert [p["period"] for p in b["periods"] if p["used"]] == [
        "2023-03-31",
        "2022-12-31",
        "2022-03-31",
    ]
    assert a["periods"][0] == b["periods"][0]
    assert len(a["periods"][1]["versions"]) == 1
    old, new = b["periods"][1]["versions"]
    assert [old["known"], new["published"], new["known"], new["effective"]] == [
        "2023-04-12",
        "2023-04-12",
        "2023-07-07",
        "2023-07-10",
    ]
    assert all("2023-07-07" != r["known"] for p in a["periods"] for r in p["versions"])
    assert b["components"]["估值分母"] == pytest.approx(910000)
    with pytest.raises(Problem, match="交易日"):
        examine(m, date(2023, 7, 8))
    with pytest.raises(Problem, match="上市区间"):
        examine(m, MONDAY, symbol=CODES[ETF])
    with pytest.raises(Problem, match="价格因子"):
        examine(m, MONDAY, "momentum20")


def test_missing_or_bad_bases_never_filled_or_replaced_with_earlier_periods():
    r, c = observations()
    r[20]["parent"] = -1000
    r[24]["equity"] = -100
    r[24]["cash"] = -9e6
    r[24]["parent"] = -1e6
    r[24]["debt"] = np.nan
    r[18]["core"] = np.nan
    m = attach(records=r, caps=c)
    v = view(m, FRIDAY)
    for key in (
        "pe_ttm",
        "pcf_ttm",
        "pb",
        "roe_ttm",
        "debt",
        "profit_yoy",
        "profitable_quarters",
        "core_share",
    ):
        assert np.isnan(calculate(v, key)[0]), key
        assert examine(m, FRIDAY, key)["reason"]
    assert calculate(v, "cash_margin")[0] < 0
    assert calculate(v, "parent_margin")[0] < 0
    m = attach(records=r[(r["period"] != 20220331)])
    assert "所需财报" in examine(m, FRIDAY)["reason"]
    assert examine(m, FRIDAY, "roe")["value"] == pytest.approx(12.4)
    m = attach(records=r[r["code"] != CODES[0].encode()])
    assert "没有可见" in examine(m, FRIDAY)["reason"]
    assert examine(m, FRIDAY, "market_cap")["value"] > 0
    m = attach()
    assert "超过" in examine(m, FRIDAY, max_report_days=60)["reason"]
    i = m.dates.index(FRIDAY)
    m.flags[i, 0] ^= TRADED
    assert "停牌" in examine(m, FRIDAY)["reason"]
    assert examine(m, FRIDAY, "eps")["value"] is not None


def test_capital_requires_both_publication_and_effective_date():
    _, c = observations()
    events = np.array(
        [
            (CODES[0], 20230703, 20230707, 2e6, NOTICE, b""),
            (CODES[0], 20230712, 20230707, 3e6, NOTICE, b""),
            (CODES[0], 20230703, 20230714, 11e6, NOTICE, b""),
        ],
        dtype=CAPITAL,
    )
    m = attach(sample(), caps=np.r_[events, c])
    assert [
        view(m, d).market_value[0] for d in (FRIDAY, MONDAY, date(2023, 7, 12), date(2023, 7, 17))
    ] == [10e6, 20e6, 30e6, 30e6]
    assert examine(m, MONDAY)["capital"]["notice"] == str(FRIDAY)
    m = attach(caps=c[1:])
    assert examine(m, MONDAY, "pe_ttm")["value"] is None
    assert examine(m, MONDAY, "eps")["value"] == pytest.approx(0.21)


def test_sparse_lookup_equals_brute_force_when_unordered_and_after_retirement():
    r, c = observations()
    np.random.default_rng(477).shuffle(r)
    m = attach(records=r, caps=c)
    for i in list(range(0, len(m.dates), 43)) + [m.dates.index(d) for d in (FRIDAY, MONDAY)]:
        picks = np.array([3, 0, 11, 7, 1, 9, 4, 2])
        v = asof(m, i, picks)
        for offset, j in enumerate(picks):
            visible = r[(r["known"] < stamp(m.dates[i])) & (r["code"] == CODES[j].encode())]
            best = max(visible, key=lambda x: (x["period"], x["known"]))
            assert (v.value("period")[offset], v.value("known")[offset]) == (
                best["period"],
                best["known"],
            )
            for lag in (1, 4, 8):
                year, q = divmod(int(v.q[offset]) - lag, 4)
                end = (year + 1900) * 10000 + (331, 630, 930, 1231)[q]
                rows = visible[visible["period"] == end]
                assert v.value("known", lag)[offset] == max(rows["known"], default=0)
    assert len(asof(m, 500, []).current) == 0


@pytest.mark.parametrize(
    "changes",
    [
        {},
        {"minimum": 2, "maximum": 1},
        {"scale": "percentile", "maximum": 101},
        {"scale": "percentile", "minimum": -1},
        {"scale": "score", "maximum": 0},
        {"minimum": float("nan")},
        {"maximum": float("inf")},
        {"maximum": "0.0000001"},
    ],
)
def test_bound_rejects_ambiguous_ranges(changes):
    with pytest.raises(ValidationError):
        Bound(field="roe", **changes)


def test_bound_and_factor_specs_are_unambiguous():
    b = dict(field="roe", maximum="0")
    with pytest.raises(ValidationError):
        pick(bounds=[b, b])
    with pytest.raises(ValidationError):
        pick(max_report_days=0)
    with pytest.raises(ValidationError):
        pick("nonexistent")
    with pytest.raises(ValidationError):
        pick(factors=[dict(field="roe", direction="low", weight=80)] * 2)
    with pytest.raises(ValidationError):
        pick(bounds=[dict(field=f, maximum=1) for f in list(CATALOG)[:9]])
    model = pick("roe", bounds=[b, dict(field="dividend365", minimum=0)])
    assert model.fields == ["roe", "dividend365"] and model.financial and model.dividends


def blend(**kwargs):
    return pick(
        factors=[
            dict(field="roe_ttm", weight=3, direction="high"),
            dict(field="pe_ttm", weight=2, direction="low"),
            dict(field="momentum20", weight=1, direction="high"),
        ],
        **kwargs,
    )


def test_constraints_use_independent_pre_screen_percentiles_and_then_rerank():
    # Stocks j=0..11 have ROE strictly increasing with j. Limit debt to j<=7.
    # Re-ranking ROE *after* this first condition would admit j=4 and j=5 as well.
    m = attach()
    i = m.dates.index(FRIDAY)
    rules = [dict(field="debt", maximum=55), dict(field="roe", scale="percentile", minimum=50)]
    results = []
    for bounds in (rules, rules[::-1]):
        s = mandate(pick("roe", bounds=bounds))
        cut = section(m, i, s)
        assert cut.report["pool"] == len(cut.base) == 12
        assert list(cut.picks) == [6, 7] and list(cut.ranks["roe"]) == [0, 100]
        assert cut.report["excluded"]["bounds"] == 10
        assert sum(x["failed"] for x in cut.report["constraints"]) == 10
        weights, report = rank(m, i, s, [], full=True)
        assert weights == {6: 50, 7: 50}
        assert report["rows"][0]["filing"]["known"] == 20230425
        assert len(report["removed"]["bounds"]) == 10
        assert report["issues"]["0"]["field"] == "roe"
        assert report["issues"]["0"]["metric"] == 0
        assert report["issues"]["11"]["value"] == 75
        assert report["rows"][0]["quantiles"]["roe"] == pytest.approx(700 / 11)
        results.append([r["symbol"] for r in report["rows"]])
    assert results[0] == results[1]


def test_coverage_funnel_and_missing_factors_including_all_missing():
    r, c = observations()
    r = r[
        (r["code"] != CODES[0].encode())
        & ((r["code"] != CODES[1].encode()) | (r["period"] < 20220630))
    ]
    r["roe"][r["code"] == CODES[2].encode()] = np.nan
    m = attach(records=r, caps=c)
    i = m.dates.index(FRIDAY)
    s = mandate(pick("roe"))
    cut = section(m, i, s, full=True)
    assert cut.report["coverage"]["roe"] == 9
    for j, reason in enumerate(("unpublished", "stale", "incomplete")):
        assert cut.report["removed"][reason] == [j]
        assert cut.report["issues"][str(j)]["field"] == "roe"
        assert cut.report["issues"][str(j)]["value"] is None
    assert sum(cut.report["excluded"].values()) + len(cut.picks) == 12
    all_missing = mandate(pick("roe", max_report_days=30))
    q = Profile(signal=FRIDAY, fingerprint=m.fingerprint, study=all_missing, field="roe")
    out = profile(q, m)
    assert out["median"] is None and out["distribution"]["valid"] == 0
    assert not out["leaders"] and not out["candidates"]
    assert out["exposure"][0]["points"] is None


def test_a_single_cross_section_for_profile_weights_rank_and_evidence():
    m = attach()
    s = mandate(blend(bounds=[dict(field="debt", maximum=55)]), [(ETF, 25)])
    query = Profile(signal=MONDAY, fingerprint=m.fingerprint, study=s, field="roe_ttm")
    info = profile(query, m)
    assert set(info["counts"]) == set(CATALOG)
    assert info["counts"]["roe_ttm"] == info["distribution"]["valid"] == 12
    assert info["screen"]["eligible"] == 8 and info["screen"]["base"] == 12
    assert sum(info["distribution"]["bins"]) == 12
    assert sum(f["weight"] for f in info["exposure"]) == pytest.approx(100)
    _, report = rank(m, m.dates.index(MONDAY), s, [], full=True)
    assert [x["symbol"] for x in info["leaders"]] == [x["symbol"] for x in report["rows"]]
    scores = []
    for r in info["leaders"]:
        if r["selected"]:
            scores.append(r["score"])
        assert r["value"] == examine(m, MONDAY, symbol=r["symbol"], k="roe_ttm")["value"]
    assert sum(x["points"] for x in info["exposure"]) == pytest.approx(np.mean(scores))
    assert set(info["correlations"]) == {"pe_ttm", "momentum20", "debt"}
    assert correlation(np.ones(5), np.arange(5)) is None
    assert correlation(np.arange(5), -np.arange(5)) == -1
    assert distribution(np.array([5, np.nan, 5]))["bins"] == [2]
    raw = np.r_[np.arange(1, 300), [100000] * 5]
    assert distribution(raw)["log"]
    assert sum(distribution(raw)["bins"]) == len(raw)


def test_daily_bar_only_mode_has_no_substitute_for_reports_or_out_of_range_data():
    m = sample()
    s = mandate(pick())
    result = profile(Profile(study=s, signal=FRIDAY, fingerprint=m.fingerprint, field="pb"), m)
    assert not result["available"] and result["screen"]["base"] == 12
    assert set(result["counts"]) == set(WINDOW)
    with pytest.raises(Problem, match="同步历史财报"):
        section(m, 640, mandate(blend()))
    m = attach()
    m.financial.summary.update(through=str(FRIDAY))
    with pytest.raises(Problem, match="超出"):
        section(m, m.dates.index(MONDAY), mandate(blend()))
    assert section(m, m.dates.index(MONDAY), s).picks.size > 0


def test_no_peek_under_future_price_report_and_share_shocks():
    r, c = observations()
    m = attach()
    cutoff = m.dates.index(FRIDAY)
    early = past_only(m, cutoff)
    assert early.financial.filings.rows["known"].max() < stamp(FRIDAY)
    s = mandate(blend(), [(ETF, 25)], start=date(2022, 6, 6), end=FRIDAY)
    original = simulate(s, early)
    baseline = diagnose(s, early)
    r["parent"][r["known"] >= stamp(FRIDAY)] = 1e15
    r["equity"][r["known"] >= stamp(FRIDAY)] = np.nan
    c = np.r_[c, np.array([(CODES[0], 20230404, stamp(FRIDAY), 1e13, NOTICE, b"")], dtype=CAPITAL)]
    shock = attach(records=r, caps=c)
    shock.close[cutoff + 1 :, :] *= 3
    shock.amount[cutoff + 1 :, :] = 0
    shock.opening[cutoff + 1 :, :] = 0
    assert diagnose(s, shock) == baseline
    assert examine(early, FRIDAY) == examine(shock, FRIDAY)
    assert rank(early, cutoff, s, [], full=True) == rank(shock, cutoff, s, [], full=True)
    replay = simulate(s, shock)
    for key in ("cycles", "orders", "positions", "curve", "stats"):
        assert replay[key] == original[key]


def test_mixed_trading_diagnostics_and_basket_prefix_including_later_delisting():
    m = attach()
    s = mandate(blend(), [(ETF, 20), (ETF + 1, 15)], start=date(2022, 4, 4), end=date(2024, 5, 31))
    result = simulate(s, m)
    for cycle in result["cycles"]:
        signal = date.fromisoformat(cycle["signal"])
        for row in cycle["screen"]["rows"]:
            record = row["filing"]
            assert record["period"] < record["published"] <= record["known"] < stamp(signal)
    audit = diagnose(s, m)
    assert audit["universe"]["departed"][0]["symbol"] == CODES[9]
    assert all(p["signal"] < p["entry"] <= p["end"] for p in audit["periods"])
    for k, test in audit["summary"].items():
        xs = [a["tests"][k]["ic"] for a in audit["periods"] if a["tests"][k]["ic"] is not None]
        assert test["ir"] == pytest.approx(np.mean(xs) / np.std(xs, ddof=1), abs=2e-6)
        assert 0 <= test["positive"] <= 100 and 0 <= test["turnover"] <= 100
    for pivot in (FRIDAY, MONDAY, date(2023, 12, 29)):
        assert partition(s, m, pivot, result)["ok"]
    other = mandate(
        pick("roe", bounds=[dict(field="current", minimum=2)]), frequency="quarterly", name="按季"
    )
    basket = Basket(
        name="两组",
        start=s.start,
        end=s.end,
        capital=100000,
        benchmark=None,
        sleeves=[dict(weight=60, study=s), dict(weight=40, study=other)],
    )
    assert compose(basket, m)["positions"]
    assert partition(basket, m, FRIDAY)["ok"]


def test_optional_calendar_filter_masks_comparatives_without_reverting_to_old_versions():
    r, c = observations()
    # Q1 itself is matched, the prior year's amendment isn't.
    r[-1]["matched"] = 0
    m = attach(records=r, caps=c)
    assert examine(m, FRIDAY, require_calendar=True)["value"] is not None
    assert examine(m, MONDAY)["value"] is not None
    assert "交叉核对" in examine(m, MONDAY, require_calendar=True)["reason"]
    assert examine(m, MONDAY, "eps", require_calendar=True)["value"] == pytest.approx(0.21)
    i = m.dates.index(MONDAY)
    s = mandate(pick("pe_ttm", require_calendar=True))
    cut = section(m, i, s, full=True)
    assert cut.report["removed"]["incomplete"] == [0]
    out = profile(Profile(signal=MONDAY, study=s, fingerprint=m.fingerprint, field="pe_ttm"), m)
    assert out["counts"]["pe_ttm"] == 11
    assert out["counts"]["eps"] == 12
    assert out["counts"]["profit_cagr3"] == 11


def test_missing_three_year_endpoint_and_nonpositive_terminal_profit():
    r, c = observations()
    r[24]["parent"] = -1e7
    m = attach(records=r, caps=c)
    assert "端点" in examine(m, FRIDAY, "profit_cagr3")["reason"]
    r = r[r["period"] != 20191231]
    m = attach(records=r, caps=c)
    assert examine(m, FRIDAY, "sales_cagr3")["value"] is None
    assert examine(m, FRIDAY, "sales_ttm_yoy")["value"] is not None
    assert len([p for p in examine(m, FRIDAY, "sales_cagr3")["periods"] if p["used"]]) == 6


def test_monthly_issuer_chart_never_uses_partial_future_month_or_later_amendments():
    from quantagent.equity.research import chronology

    m = attach()

    def hist(tape, day, key="pe_ttm"):
        return chronology(
            Evidence(signal=day, fingerprint=m.fingerprint, field=key, symbol=CODES[0]), tape
        )

    friday = hist(m, FRIDAY)
    monday = hist(m, MONDAY)
    assert friday["values"][:-1] == monday["values"][:-1]
    assert friday["values"][-2]["day"] == date(2023, 6, 30)
    assert friday["values"][-1]["value"] != monday["values"][-1]["value"]
    assert len(monday["reports"]) == len(friday["reports"]) + 1
    assert max(r["known"] for r in friday["reports"]) < str(FRIDAY)
    assert [r["eps"] for r in monday["reports"] if r["period"] == "2022-12-31"] == pytest.approx(
        [0.9, 0.8]
    )
    for p in monday["values"]:
        assert p["value"] == examine(m, p["day"])["value"]
    clipped = past_only(m, m.dates.index(FRIDAY))
    assert hist(clipped, FRIDAY) == friday
    assert hist(m, date(2019, 11, 1))["percentile"] is None
    assert hist(m, FRIDAY, "debt")["percentile"] == 50
    tail = hist(m, m.dates[-1])
    assert len(tail["values"]) == 61
    assert tail["valid"] == 60
    with pytest.raises(Problem):
        hist(m, MONDAY, "volatility60")


def test_post_split_old_share_count_cannot_create_artificially_cheap_valuation():
    m = sample()
    idx = m.dates.index(FRIDAY)
    m.actions[idx][0] = dict(split="2")
    m.close[idx:, 0] //= 2
    before = m.dates[idx - 1]
    r, c = observations()
    after = m.dates[idx + 2]
    fixed = np.r_[c, np.array([(CODES[0], stamp(after), 0, 2e6, 1, b"")], dtype=CAPITAL)]
    attach(m, r, fixed)
    original = examine(m, before, "market_cap")["value"]
    assert original == pytest.approx(0.1)
    assert "除权" in examine(m, FRIDAY)["reason"]
    assert examine(m, MONDAY, "market_cap")["value"] is None
    assert examine(m, MONDAY, "eps")["value"] == 0.21
    assert examine(m, after, "market_cap")["value"] == original
    early = past_only(m, idx)
    assert examine(early, FRIDAY)["reason"] == examine(m, FRIDAY)["reason"]
