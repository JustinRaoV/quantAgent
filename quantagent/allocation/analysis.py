"""Fund the entire grid without recycling terminal capital between independent tests."""

from __future__ import annotations

import hashlib

import numpy as np

from ..db import Problem, dump
from ..equity.experiments import MAIN, refits
from ..equity.neutral import INDUSTRY_SHA
from ..equity.policy import VERSION as SIGNAL_VERSION
from ..equity.simulation import ENGINE
from .attribution import rounded, run_book
from .design import BASE, CATALOG, FIT, PROTOCOL, SHA, mandate, scale_costs
from .inference import paired
from .observation import snapshot
from .robustness import VERSION as ROBUSTNESS_VERSION
from .robustness import checks

VERSION = "allocation-1.0"
WINDOWS = PROTOCOL["windows"]
YEARS = range(2021, 2027)


def identity(tape):
    source = [
        VERSION,
        ROBUSTNESS_VERSION,
        SHA,
        INDUSTRY_SHA,
        ENGINE,
        SIGNAL_VERSION,
        tape.fingerprint,
        mandate(CATALOG["stock25.monthly"], *WINDOWS["full"]).model_dump(),
    ]
    return hashlib.sha256(dump(source).encode()).hexdigest()


def monthly(run):
    marks = {}
    for p in run["curve"]:
        marks[p["day"].strftime("%Y-%m")] = float(p["value"])
    series = np.array([float(run["stats"]["initial"]), *marks.values()])
    if (series[:-1] <= 0).any():
        raise Problem("月初资产已归零，无法计算配对月收益")
    return list(marks), series, (100 * (series[1:] / series[:-1] - 1))


def basic(run):
    s = run["stats"]
    return {
        k: float(s[k]) if s[k] is not None else None
        for k in (
            "ending",
            "return_pct",
            "cagr",
            "max_drawdown",
            "volatility",
            "sharpe",
            "trade_cost",
        )
    }


def rolling(wealth, labels, span):
    if span >= len(wealth):
        return None
    gains = (wealth[span:] / wealth[:-span] - 1) * 100
    k = int(np.argmin(gains))
    return dict(
        count=len(gains),
        minimum=rounded(gains[k]),
        median=rounded(np.median(gains)),
        maximum=rounded(np.max(gains)),
        positive=int(np.sum(gains > 0)),
        start=labels[k],
        end=labels[k + span - 1],
    )


def summarize(run, stress):
    s = run["stats"]
    labels, wealth, vector = monthly(run)
    nav = np.array([float(bar["value"]) for bar in run["curve"]])
    drawdown = np.array([float(bar["drawdown"]) for bar in run["curve"]])
    recovered = None
    if drawdown.min() < 0:
        trough = int(drawdown.argmin())
        index = np.flatnonzero(drawdown[trough:] >= 0)
        if index.size:
            recovered = run["curve"][trough + int(index[0])]["day"]
    tick = np.arange(len(nav))
    longest = int(np.max(tick - np.maximum.accumulate(np.where(drawdown >= 0, tick, -1))))
    cash = next(x for x in run["attribution"]["rows"] if x["symbol"] == "cash")
    return dict(
        **basic(run),
        initial=float(s["initial"]),
        run_id=run["run_id"],
        start=run["start"],
        end=run["end"],
        sessions=run["sessions"],
        peak=s["peak_day"],
        trough=s["trough_day"],
        recovered=recovered,
        underwater=longest,
        trade_count=s["trade_count"],
        reviews=s["reviews"],
        costs={k: float(v) for k, v in s["costs"].items()},
        turnover=rounded(float(s["turnover"]) / np.mean(nav) * 12 / len(vector)),
        blocked=s["blocked"],
        cash=cash["mean"],
        unplanned=rounded(cash["mean"] - cash["target"]),
        stale_days=s["stale_days"],
        up=int(np.sum(vector > 0)),
        worst=rounded(np.min(vector)),
        worst_date=labels[int(np.argmin(vector))],
        monthly=np.round(vector, 9).tolist(),
        risk=run["attribution"],
        rolling={n: rolling(wealth, labels, n) for n in (12, 24)},
        stress=basic(stress) if stress else None,
    )


def run_window(tape, study, *, yearly=None, stress=True, history=False):
    primary = run_book(study, tape, detail=True, yearly=yearly, history=history)
    adverse = run_book(scale_costs(study), tape, yearly=yearly) if stress else None
    return summarize(primary, adverse), primary


def series(run):
    return [int(p["value"] * 100) for p in run["curve"]]


def evaluate(tape, item):
    row = dict(item)
    paths = {}
    dates = {}
    for name, period in WINDOWS.items():
        study = mandate(item, *period)
        summary, result = run_window(tape, study)
        row[name] = summary
        dates[name] = [p["day"] for p in result["curve"]]
        paths[name] = series(result)
    row["years"] = []
    for year in YEARS:
        end = min(WINDOWS["full"][1], f"{year}-12-31")
        run = run_book(mandate(item, f"{year}-01-01", end), tape)
        row["years"].append(dict(year=year, **basic(run)))
    return row, paths, dates


def variant(tape, key, period, *, yearly=None, **replacements):
    row = CATALOG[key]
    if replacements:
        row = dict(row, mix=replacements)
    study = mandate(row, *period)
    result = run_book(study, tape, yearly=yearly, detail=True)
    return dict(
        key=key,
        mix=row["mix"],
        frequency=row["frequency"],
        start=result["start"],
        end=result["end"],
        sessions=result["sessions"],
        run_id=result["run_id"],
        cash=next(x["mean"] for x in result["attribution"]["rows"] if x["symbol"] == "cash"),
        **basic(result),
    )


def diagnostics(tape, factors):
    rows = {}
    for k in ("us", "gold"):
        mix = dict(CATALOG[BASE]["mix"])
        mix["cash"] = mix.pop(k)
        rows["without_" + k] = variant(tape, BASE, WINDOWS["full"], **mix)
    for family in ("permanent", "split", "weather", "weather4"):
        for freq in PROTOCOL["frequency"]:
            key = family + "." + freq
            mix = dict(CATALOG[key]["mix"])
            mix["ultra"] = mix.pop("long")
            rows["ultra_" + key] = variant(tape, key, WINDOWS["late"], **mix)
    for family in ("index25", "balanced", "permanent"):
        first = "2018-01-01" if family == "permanent" else "2016-01-04"
        for freq in ("monthly", "annual"):
            key = family + "." + freq
            rows["earlier_" + key] = variant(tape, key, (first, "2020-11-30"))
            rows["extended_" + key] = variant(tape, key, (first, WINDOWS["full"][1]))
    if factors:
        fit = factors["fit"]
        if (
            fit["fields"] != FIT["fields"]
            or fit["shrunk"] != FIT["shrunk"]
            or fit["through"] != PROTOCOL["stock"]["through"]
            or factors["fingerprint"] != tape.fingerprint
        ):
            raise Problem("主板研究与固定的训练截止日、权重或行情不匹配")
        schedule = refits(MAIN, factors["folds"], "selected_shrunk")
        for family in ("stock10", "stock20", "stock25", "mixed40"):
            key = family + ".monthly"
            for window, span in WINDOWS.items():
                rows["refit_" + key + "_" + window] = variant(tape, key, span, yearly=schedule)
    return rows


def analyze(library, trials, progress=lambda *_: None):
    tape = library.market()
    factors = None
    if trials.ready():
        cached = trials._load("main")
        if cached and cached.get("fingerprint") == tape.fingerprint:
            factors = trials.read("main")
    if (
        tape.fingerprint == PROTOCOL["market"]
        and factors
        and factors["id"] != PROTOCOL["stock_study"]
    ):
        raise Problem("主板研究版本与原实验不一致")
    rows = {}
    paths = {}
    calendar = {}
    for i, (key, item) in enumerate(CATALOG.items()):
        progress(item["name"], i * 40 // len(CATALOG))
        row, series_by_window, dates = evaluate(tape, item)
        if calendar and dates != calendar:
            raise Problem("资产配置方案的交易日不一致")
        calendar = dates
        paths[key] = series_by_window
        rows[key] = row
    progress("重抽配对月份", 41)
    inference = paired(rows)
    progress("期限、历史区间与年度重估", 42)
    extra = diagnostics(tape, factors)
    report = dict(
        id=identity(tape),
        version=VERSION,
        fingerprint=tape.fingerprint,
        protocol=SHA,
        original=tape.fingerprint == PROTOCOL["market"],
        main_id=factors["id"] if factors else None,
        refits=[
            {k: f[k] for k in ("year", "through", "fields", "weights")} for f in factors["folds"]
        ]
        if factors
        else [],
        rows=rows,
        calendar=calendar,
        paths=paths,
        tests=inference,
        diagnostics=extra,
        sensitivities=checks(tape, rows, progress),
    )
    progress("单独核对延伸行情", 98)
    try:
        report["observation"] = snapshot(library, report)
    except (Problem, ValueError, OSError, KeyError):
        report["observation"] = None
        report["observation_note"] = (
            "补充行情缺失或核对未通过，未提供 12 月期末持仓静态估值。主实验截止日不变。"
        )
    return report
