"""Compare continuous benchmarks, listing-aware links and whole-lot funded execution."""

from __future__ import annotations

from calendar import monthrange

import numpy as np

from ..analysis import run_window
from ..attribution import run_book
from ..design import CATALOG, mandate
from . import CAPITAL, END, PLANS, PROTOCOL, START, add, months
from .extensions import fit
from .metrics import measure, mix, pct
from .panel import ETF
from .parse import require
from .premiums import compare, mark

BOOKS = {
    "equal": "equal",
    "weather": "weather4",
    "split": "split",
    "permanent": "permanent",
    "eq40": "eq40",
    "balanced": "balanced",
}


def linked(panel, weights, t, *, actual=False, exchange=False):
    """Link only complete monthly returns, never the two series' absolute index levels."""
    columns = {}
    for name in weights:
        if name == "cash":
            continue
        data = panel.r["etf_" + name]
        first = panel.funds[name]["first"]
        if actual:
            require(first <= t[0], f"{name} 仍未上市")
        if t[0] >= first:
            columns[name] = panel.take("etf_" + name, t)
            continue
        before = panel.r[name]
        if exchange and name in ("cn5", "cn7", "gold"):
            ref = {"cn5": "sse5", "cn7": "sse10", "gold": "sge"}[name]
            alt = panel.r[ref]
            # Only use the additional benchmark once it has a full return. Later gaps must still fail.
            stamp = min(alt)
            before = {m: v for m, v in before.items() if m < stamp} | alt
        columns[name] = np.array([data[m] if m >= first else before[m] for m in t])
    return mix(panel, weights, t, override=columns)


def funded(tape, name, t, latest, frequency="monthly"):
    end = monthrange(*map(int, t[-1].split("-")))[1]
    rule = mandate(
        CATALOG[name + "." + frequency], t[0] + "-01", t[-1] + f"-{end}", capital=CAPITAL
    )
    report, run = run_window(tape, rule, stress=True)
    x = np.asarray(report["monthly"]) / 100
    require(
        len(x) == len(t) and abs(CAPITAL * np.prod(1 + x) - report["ending"]) < 0.05,
        "成交回放复核 " + name,
    )
    keys = (
        "start",
        "end",
        "sessions",
        "trade_count",
        "trade_cost",
        "blocked",
        "cash",
        "unplanned",
        "max_drawdown",
        "peak",
        "trough",
        "recovered",
        "stale_days",
        "stress",
        "monthly",
        "run_id",
    )
    shares = sum(int(r["shares"]) for r in run["positions"] if r["symbol"] == "513100.SH")
    return dict(
        **{k: report[k] for k in keys},
        exposures=run["attribution"]["rows"],
        blockedBy=run["attribution"]["blocked_by"],
        metrics=measure(x, t, detail=True),
        terminal=mark(shares, report["ending"], len(t), latest),
    )


def cold_starts(tape, panel, progress):
    """Fresh, independently funded entry for every eligible month. No chained proceeds."""
    result = {}
    t = months("2019-02", END)
    cpi = panel.take("cpi", [add(t[0], -1), *t], levels=True)
    for k, family in BOOKS.items():
        progress("逐月模拟建仓 · " + PROTOCOL["plans"][k][0])
        result[k] = {}
        for h in (12, 36, 60):
            runs = []
            for i in range(len(t) - h + 1):
                start, stop = t[i], t[i + h - 1]
                last = monthrange(*map(int, stop.split("-")))[1]
                rule = mandate(
                    CATALOG[family + ".monthly"], start + "-01", stop + f"-{last}", capital=CAPITAL
                )
                book = run_book(rule, tape, detail=True)
                a = book["stats"]
                path = book["curve"]
                require(
                    str(path[0]["day"])[:7] == start and str(path[-1]["day"])[:7] == stop,
                    "建仓边界",
                )
                value = float(a["ending"])
                trough = min(float(x["value"]) for x in path)
                actual = value * cpi[i] / cpi[i + h]
                free = next(r["mean"] for r in book["attribution"]["rows"] if r["symbol"] == "cash")
                runs.append(
                    dict(
                        first=start,
                        last=stop,
                        final=value,
                        real=round(actual, 2),
                        floor=min(CAPITAL, trough),
                        drawdown=float(a["max_drawdown"]),
                        cagr=pct((value / CAPITAL) ** (12 / h) - 1),
                        cost=float(a["trade_cost"]),
                        cash=free,
                        count=a["trade_count"],
                        blocked=a["blocked"],
                        id=book["run_id"],
                    )
                )
            result[k][str(h)] = runs
    return result


def validate(panel, tape, src, progress=lambda _: None):
    navs = compare(panel, src, tape)
    latest = navs["ndx"]["latest"]
    t = months(START, END)
    stitched = {}
    for key in BOOKS:
        weights = PLANS[key]
        raw = linked(panel, weights, t)
        local = linked(panel, weights, t, exchange=True)
        stamps = [panel.funds[k]["first"] for k in weights if k != "cash"]
        stitched[key] = dict(
            metrics=measure(raw, t, detail=True),
            fullFrom=max(stamps),
            firstLink=min(stamps),
            exchange=measure(local, t, detail=True),
            exchangeMonthly=np.round(local * 100, 8).tolist(),
            monthly=np.round(raw * 100, 8).tolist(),
        )
    windows = {}
    for code, left, books in [
        ("joint", "2019-02", BOOKS),
        ("long", "2017-09", {"permanent": "permanent"}),
        (
            "commodity",
            "2020-02",
            {"equal": "equal", "weather": "weather4", "weatherLocal": "weather", "split": "split"},
        ),
        ("previous", "2021-01", BOOKS),
    ]:
        span = months(left, END)
        rows = {}
        for name, rule in books.items():
            plan = PLANS.get(name)
            weights = plan or {
                "ndx": 15,
                "div": 15,
                "cn5": 15,
                "cn7": 40,
                "gold": 7.5,
                "metal": 2.5,
                "energy": 2.5,
                "soy": 2.5,
            }
            trade = funded(tape, rule, span, latest)
            etf = linked(panel, weights, span, actual=True)
            rows[name] = dict(
                base=measure(mix(panel, plan, span), span) if plan else None,
                fund=measure(etf, span),
                book=trade,
            )
        windows[code] = dict(first=left, last=END, months=len(span), rows=rows)
    checks = []
    for k, role in ETF.items():
        if role not in {"soy", "metal", "energy"}:
            stamp = panel.funds[k]["first"]
            checks.append(fit(panel, "etf_" + k, k, stamp, END))
    checks += [
        fit(panel, "sge", "gold", "2008-09", END),
        fit(panel, "sse5", "cn5", "2008-02", END),
        fit(panel, "sse10", "cn7", "2009-01", END),
        fit(panel, "point5", "cn5", "2008-02", END),
        fit(panel, "point10", "cn7", "2008-02", END),
    ]
    for k, stamp in [
        ("us7", START),
        ("us20", START),
        ("gold", START),
        ("us5", "2007-02"),
        ("goods", "2006-10"),
    ]:
        checks.append(fit(panel, k + "Fund", k, stamp, END))
    cadence = {}
    for plan, rule in BOOKS.items():
        variants = {"monthly": windows["joint"]["rows"][plan]["book"]}
        for freq in ("quarterly", "semiannual", "annual"):
            variants[freq] = funded(tape, rule, months("2019-02", END), latest, freq)
        cadence[plan] = variants
    return dict(
        stitched=stitched,
        windows=windows,
        funds=panel.funds,
        checks=checks,
        cadence=cadence,
        navs=navs,
        starts=cold_starts(tape, panel, progress),
    )
