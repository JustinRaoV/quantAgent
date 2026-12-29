"""Recompute the 10万元 study from CSV files only. Requires NumPy, no account or server."""

from __future__ import annotations

import csv
import math
import sys
from collections import defaultdict
from datetime import date
from pathlib import Path

import numpy as np


def require(condition, description):
    if not condition:
        raise ValueError(f"校验不通过 · {description}")


def read(folder, name, expect=None):
    with (folder / f"{name}.csv").open(encoding="utf-8-sig", newline="") as f:
        rows = list(csv.DictReader(f))
    require(rows and (expect is None or len(rows) == expect), name)
    return rows


def same(value, expected, name, tol=0.000001):
    require(abs(float(value) - expected) <= tol, name)


def paths(folder):
    summary = {(r["方案"], r["区间"]): r for r in read(folder, "summary", 345)}
    require(len(summary) == 345, "重复的方案或区间")
    first = {}
    component = defaultdict(list)
    for r in read(folder, "attribution"):
        component[r["方案"], r["区间"]].append(r)
    months = {
        (r["方案"], r["区间"], r["年月"]): float(r["净收益%"])
        for r in read(folder, "monthly", 115 * 141)
    }
    for phase, n in (("early", 35), ("late", 35), ("full", 71)):
        daily = read(folder, "daily_" + phase)
        days = [r["交易日"] for r in daily]
        require(days == sorted(set(days)), phase)
        years = ((date.fromisoformat(days[-1]) - date.fromisoformat(days[0])).days + 1) / 365
        ids = sorted(set(daily[0]) - {"交易日"})
        require(len(ids) == 115, "方案数量")
        by_month = {d[:7]: k + 1 for k, d in enumerate(days)}
        require(len(by_month) == n, "月份数量")
        for key in ids:
            s = summary[key, phase]
            require(
                (s["首日"], s["末日"], int(s["交易日数"])) == (days[0], days[-1], len(days)), key
            )
            same(s["本金元"], 100000, key)
            p = np.array([100000.0, *[float(r[key]) for r in daily]])
            ret = p[1:] / p[:-1] - 1
            high = np.maximum.accumulate(p)
            bottom = int((p / high).argmin())
            same(s["期末资产元"], p[-1], key)
            same(s["累计收益%"], 100 * (p[-1] / p[0] - 1), key)
            same(s["年化收益%"], 100 * ((p[-1] / p[0]) ** (1 / years) - 1), key)
            same(s["最大回撤%"], 100 * (p[bottom] / high[bottom] - 1), key)
            same(s["年化波动%"], 100 * ret.std(ddof=1) * math.sqrt(250), key)
            for field, total in (
                ("净盈亏元", p[-1] - p[0]),
                ("实配均值%", 100),
                ("净风险贡献%", 100),
                ("期末市值元", p[-1]),
                ("最大回撤期间盈亏元", p[bottom] - high[bottom]),
            ):
                same(
                    sum(float(r[field]) for r in component[key, phase]), total, key + field, 0.0001
                )
            ends = p[[0, *by_month.values()]]
            monthly = np.diff(ends) / ends[:-1] * 100
            for month, v in zip(by_month, monthly, strict=True):
                same(months[key, phase, month], v, key + month, 5.1e-10)
            if phase == "late":
                first[key] = np.round(monthly, 9)
    return summary, first


def contrasts(folder, summary, returns):
    data = read(folder, "tests", 130)
    pairs = [(r["方案"], r["对照"]) for r in data]
    require(len(set(pairs)) == 130, "重复比较")
    require(
        {a for a, b in pairs if b == "equal.monthly"} == set(returns) - {"equal.monthly"},
        "参照比较",
    )
    excess = np.column_stack([returns[a] - returns[b] for a, b in pairs])
    means = excess.mean(axis=0)
    n = len(excess)
    ok = np.ones(len(pairs), dtype=bool)
    for step in (3, 6):
        # Rebuild the actual sequences. Production uses a matrix of block frequencies.
        rng = np.random.default_rng(20261228 + step)
        blocks = rng.integers(0, n, size=(8192, math.ceil(n / step)))
        idx = (blocks[:, :, None] + np.arange(step)).reshape(8192, -1)[:, :n] % n
        draws = np.vstack([excess[part].mean(axis=1) for part in np.split(idx, 32)]) - means
        error = draws.std(axis=0, ddof=1)
        scores = np.divide(abs(draws), error, out=np.zeros_like(draws), where=error > 1e-10)
        peaks = scores.max(axis=1)
        q = sorted(peaks)[math.ceil(0.95 * (len(peaks) - 1))]
        tag = f"{step}月块_"
        for j, r in enumerate(data):
            if error[j] <= 1e-10:
                require(not r[tag + "联合下界"] and not r[tag + "联合上界"], tag)
                ok[j] = False
                continue
            lo = means[j] - q * error[j]
            same(r["后段月均差_点"], means[j], tag, 1e-7)
            same(r[tag + "联合下界"], lo, tag, 1e-7)
            same(r[tag + "联合上界"], means[j] + q * error[j], tag, 1e-7)
            same(r[tag + "标准误"], error[j], tag, 1e-7)
            stat = abs(means[j] / error[j])
            for field, distribution in [("联合p", peaks), ("单项p", scores[:, j])]:
                # A sample on an FP tie may move by one draw.
                same(
                    r[tag + field],
                    (1 + np.count_nonzero(distribution >= stat)) / 8193,
                    tag,
                    1.001 / 8193,
                )
            ok[j] &= round(float(lo), 7) > 0
    years = {
        (row["方案"], int(row["独立年份_末年至11月"])): float(row["累计收益%"])
        for row in read(folder, "funded_years", 690)
    }
    for j, (a, b) in enumerate(pairs):
        r = data[j]
        victories = sum(years[a, y] > years[b, y] for y in range(2021, 2027))
        require(victories == int(r["胜出年数"]), a)
        ok[j] &= victories >= 4
        for k in ("early", "late", "full"):
            for field, tag in [("累计收益%", "累计差_点"), ("双倍费用收益%", "双倍费用差_点")]:
                delta = float(summary[a, k][field]) - float(summary[b, k][field])
                same(r[k + tag], delta, a)
                if k != "full":
                    ok[j] &= round(delta, 6) > 0
        require(int(r["全条件通过"]) == int(ok[j]), a)
    return int(ok.sum())


def serial(d):
    day = date.fromisoformat(d)
    return day.year * 12 + day.month


def rolling(folder, ids):
    starts = defaultdict(dict)
    for r in read(folder, "first_year", 6900):
        starts[serial(r["首日"])][r["方案"]] = r
        require(serial(r["末日"]) - serial(r["首日"]) == 11, r["首日"])
        same(r["低于本金最大金额元"], max(0, 100000 - float(r["首年最低收盘余额元"])), r["方案"])
    first = serial("2021-01-01")
    require(
        set(starts) == set(range(first, first + 60))
        and all(set(v) == ids for v in starts.values()),
        "起投月份",
    )
    seen = set()
    for row in read(folder, "selection", 141):
        t = serial(row["验证起始日"])
        rule = row["规则"]
        require((rule, t) not in seen and first + 13 <= t <= first + 59, "滚动选取重复或越界")
        seen.add((rule, t))
        past = starts[t - 13]
        outcome = starts[t]
        base = outcome["equal.monthly"]
        require((row["四个不重叠窗口"] == "是") == (t % 12 == 0), "年度起点")
        require(
            rule in {"过去一年收益最高", "过去一年回撤最小", "回撤不超 10% 再看收益"}, "选取规则"
        )
        field = "最大回撤%" if rule == "过去一年回撤最小" else "期末资产元"
        scores = {
            k: float(v[field])
            for k, v in past.items()
            if rule != "回撤不超 10% 再看收益" or float(v["最大回撤%"]) >= -10
        }
        tied = sorted(k for k, v in scores.items() if v == max(scores.values()))
        require(
            row["同分方案"].split() == tied
            and int(row["满足条件数"]) == len(scores)
            and int(row["首位并列数"]) == len(tied),
            rule,
        )
        best = tied[0] if tied else "现金"
        require(best == row["选中方案"], rule)
        require(
            (row["选取起始日"], row["选取截止日"])
            == (past["equal.monthly"]["首日"], past["equal.monthly"]["末日"]),
            rule,
        )
        require((row["验证起始日"], row["验证截止日"]) == (base["首日"], base["末日"]), rule)
        endings = {key: float(result["期末资产元"]) for key, result in outcome.items()}
        values = [endings[k] for k in tied] or [100000.0]
        same(row["同分验证最低期末元"], min(values), rule)
        same(row["同分验证最高期末元"], max(values), rule)
        same(row["验证期末元"], values[0], rule)
        same(row["期末差额元"], values[0] - endings["equal.monthly"], rule)
        same(row["同期四等份收益%"], float(base["累计收益%"]), rule)
        same(row["同期四等份期末元"], endings["equal.monthly"], rule)
        require(row["参照指纹"] == base["复算指纹"], rule)
        if tied:
            same(row["验证收益排名"], 1 + sum(v > values[0] for v in endings.values()), rule)
            for name, record, stamp in (
                ("前期", past[best], "选取"),
                ("验证", outcome[best], "验证"),
            ):
                same(row[name + "收益%"], float(record["累计收益%"]), rule)
                same(row[name + "最大回撤%"], float(record["最大回撤%"]), rule)
                require(row[stamp + "指纹"] == record["复算指纹"], rule)


def verify(folder):
    summary, returns = paths(folder)
    passed = contrasts(folder, summary, returns)
    rolling(folder, set(returns))
    return {"windows": len(summary), "comparisons": 130, "passed": passed, "selections": 141}


if __name__ == "__main__":
    print(verify(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent))
