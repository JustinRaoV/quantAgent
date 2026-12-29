"""A standalone report never reads a custom trial or imports results from the viewer."""

import hashlib
from copy import deepcopy

import pytest

from quantagent.db import Problem
from quantagent.equity.study_checks import check_path, compare_pairs, conjunction
from scripts.export_factor_study import export


def test_intersection_uses_largest_p_and_keeps_direction_separate():
    def cell(p, ic):
        return dict(p=p, ic=ic, val=0.1, train=0.1, spread=0.1, confirmed=ic > 0, by=p)

    results = conjunction(
        {
            "a": {"A": cell(0.001, 0.1), "B": cell(0.01, -0.03), "C": cell(None, 0)},
            "b": {"A": cell(0.5, 0.08), "B": cell(0.001, 0.03), "C": cell(0.01, 0.03)},
        }
    )
    assert results["A"]["weakest"] == "b"
    assert results["A"]["q"] == 0.75
    assert results["B"]["q"] == 0.03
    assert results["B"]["by"] == 0.055
    assert not results["B"]["sign"]
    assert results["C"]["p"] == 1 and results["C"]["n"] == 1
    with pytest.raises(Problem, match="目录"):
        conjunction({"a": {"A": cell(0.1, 0.1)}, "b": {}})


def test_joint_month_sampling_checks_dates_and_keeps_the_sign():
    def trial(k, gap):
        values = [i % 3 + gap + 0.01 * i * gap for i in range(12)]
        return {
            "key": k,
            "result": {"years": [{"year": y, "months": values} for y in (2026, 2025)]},
        }

    items = [trial("a", 0), trial("b", 0.1), trial("c", -0.3)]
    data = compare_pairs(items)
    assert data == compare_pairs(items)
    assert len(data) == 3
    assert data[0]["other"] == "a" and data[0]["key"] == "b"
    assert data[0]["mean"] == pytest.approx(0.1055)
    assert data[0]["low"] > 0 and data[0]["wins"] == 24
    assert data[1]["high"] < 0 and data[1]["wins"] == 0
    items[-1]["result"]["years"][0]["year"] = 2024
    with pytest.raises(Problem, match="日历"):
        compare_pairs(items)


def test_daily_checks_include_initial_loss_and_reject_misaligned_costs_or_months():
    r = dict(
        start="2024-01-01",
        end="2024-02-01",
        ending=108,
        return_pct=8,
        max_drawdown=-10,
        trade_cost=6,
        costs={"a": 1, "b": 5},
        years=[{"year": 2024, "months": [-10, 20] + [None] * 10}],
        curve=[["2024-01-01", 90, -10, 1], ["2024-02-01", 108, 0, 3]],
    )

    def check(changes):
        check_path(dict(study={"capital": "100"}, result={**deepcopy(r), **changes}))

    check({})
    for changes in [
        dict(trade_cost=5),
        dict(ending=109),
        dict(max_drawdown=0),
        dict(years=[{"year": 2024, "months": [-10, 19] + [None] * 10}]),
        dict(curve=[r["curve"][0], r["curve"][0], r["curve"][1]]),
        dict(curve=[r["curve"][0], ["2024-02-01", 108, 0, -1]]),
    ]:
        with pytest.raises(Problem):
            check(changes)


def test_write_once_export_is_independent_and_checksummed(tmp_path):
    out = tmp_path / "public"
    data = dict(
        web={"comment": "</script><img src=external>"},
        settings={},
        tables={"monthly": (["月"], [["甲"]])},
    )
    export(out, data)
    html = (out / "index.html").read_text()
    assert "__PUBLIC_RESULTS__" not in html and "</script><img" not in html
    assert (out / "monthly.csv").read_text(encoding="utf-8-sig") == "月\n甲\n"
    for line in (out / "sha256.txt").read_text().splitlines():
        digest, name = line.split()
        assert digest == hashlib.sha256((out / name).read_bytes()).hexdigest()
        assert (out / name).stat().st_mode & 0o077 == 0
    with pytest.raises(Problem):
        export(out, data)
    data["tables"]["bad"] = (["月"], [[1, 2]])
    with pytest.raises(Problem, match="列"):
        export(tmp_path / "bad", data)
    assert not (tmp_path / "bad").exists()
