"""Out-of-sample experiments. All paths use the regular lot-, fee- and cash-aware broker."""

from __future__ import annotations

import hashlib
from collections import Counter
from datetime import date
from decimal import Decimal as D

import numpy as np

from ..db import Problem, dump
from .census import FIELDS, IC, NAMES, SPREAD, Design
from .fundamentals import CATALOG
from .inference import allocate, bootstrap, finite, summarize, train
from .neutral import INDUSTRY_SHA
from .neutral import PROTOCOL as P
from .simulation import ENGINE, simulate
from .spec import Mandate

LABELS = {
    "benchmark": "沪深 300 ETF",
    "four_etfs": "四等份 ETF · 国内国债",
    "fixed_raw": "固定四因子 · 原始",
    "fixed_neutral": "固定四因子 · 调整后",
    "selected_equal": "训练入选 · 等权",
    "selected_shrunk": "训练入选 · 收缩优化",
    "mixed_shrunk": "优化选股 + 三只 ETF",
}
VERSION = "cross-section-5"
MAIN = Design(boards=P["boards"][:2])


def labels(design):
    result = LABELS.copy()
    if design.reference != Design().reference:
        result.update(fixed_raw="自选对照 · 原始", fixed_neutral="自选对照 · 调整后")
    return result


def ticket(name, design, fit, start, end, *, stress=False):
    if (name == "fixed_neutral" and design.control == "none") or (
        name == "mixed_shrunk" and design.stock_pct == 100
    ):
        return None
    p = P["portfolio"]
    costs = 2 if stress else 1
    fixed = {}
    selector = None
    if name == "benchmark":
        fixed = {P["baseline"]: 100}
    elif name == "four_etfs":
        fixed = P["diversified"]
    else:
        if name.startswith("fixed_"):
            factors = design.reference
        else:
            names = fit["fields"]
            if len(names) < 2:
                return None
            weights = fit["equal"] if name == "selected_equal" else fit["shrunk"]
            factors = [
                dict(field=k, direction=CATALOG[k][1], weight=w)
                for k, w in zip(names, weights, strict=True)
            ]
        if name == "mixed_shrunk" and design.stock_pct < 100:
            units, extra = divmod(100 * (100 - design.stock_pct), len(P["mixed"]))
            fixed = {k: (units + int(index < extra)) / 100 for index, k in enumerate(P["mixed"])}
        selector = dict(
            boards=design.boards,
            min_age=P["min_age"],
            min_amount=design.min_amount,
            factors=factors,
            count=design.stock_count,
            buffer=design.buffer,
            affordable=p["affordable"],
            max_per_industry=design.max_per_industry,
            require_calendar=design.require_calendar,
            neutralize="none" if name == "fixed_raw" else design.control,
        )
    return Mandate(
        name=labels(design)[name],
        start=start,
        end=end,
        benchmark=P["baseline"],
        capital=design.capital,
        frequency="monthly",
        fixed=[dict(symbol=k, weight=w) for k, w in fixed.items()],
        selector=selector,
        buy_gap_pct=p["buy_gap_pct"],
        participation_pct=p["participation_pct"],
        fee_bps=round(design.fee_bps * costs, 2),
        min_fee=round(design.min_fee * costs, 2),
        slippage_bps=round(design.slippage_bps * costs, 2),
    )


def compact(result, *, series=True):
    stats = result["stats"]
    picks = result["cycles"]
    nav = np.array([float(p["value"]) for p in result["curve"]])
    cash = np.array([float(p["cash"]) for p in result["curve"]])
    values = [float(v) for y in result["months"] for v in y["months"] if v is not None]
    selected = [c["screen"]["selected"] for c in picks if c.get("screen")]
    fees = {key: float(v) for key, v in stats["costs"].items()}
    out = {
        k: float(stats[k]) if isinstance(stats[k], D) else stats[k]
        for k in (
            "return_pct",
            "max_drawdown",
            "volatility",
            "sharpe",
            "cagr",
            "ending",
            "pnl",
            "trade_count",
            "blocked",
            "trade_cost",
            "turnover",
            "peak_day",
            "trough_day",
            "stale_days",
            "delistings",
            "reviews",
            "frozen",
        )
    }
    out.update(
        run_id=result["run_id"],
        start=result["start"],
        end=result["end"],
        positive_months=sum(v > 0 for v in values),
        months=len(values),
        worst_month=min(values),
        mean_cash=finite(
            100 * np.divide(cash, nav, out=np.zeros_like(nav), where=nav > 0).mean(), 3
        ),
        turnover_year=finite(out["turnover"] / nav.mean() * 12 / len(values), 4)
        if nav.mean() > 0
        else None,
        costs=fees,
        blocked_by=dict(Counter(str(x["reason"]) for x in result["orders"] if x.get("reason"))),
        mean_picks=finite(np.mean(selected), 2) if selected else None,
        min_picks=min(selected) if selected else None,
    )
    if series:
        out["years"] = result["months"]
        out["curve"] = [
            [p["day"], float(p["value"]), float(p["drawdown"]), float(p["cash"])]
            for p in result["curve"]
        ]
        order = sorted(result["positions"], key=lambda x: -x["pnl"])
        out["positions"] = order
        out["traded_boards"] = {
            "star": sum(1 for p in order if p["symbol"].startswith("68")),
            "growth": sum(1 for p in order if p["symbol"].startswith("30")),
        }
    return out


def simulate_set(tape, design, fit, start, end, progress, begin, span):
    rows = []
    for j, key in enumerate(P["experiments"]):
        spec = ticket(key, design, fit, start, end)
        if spec is None:
            continue
        progress(
            f"{start.year} 起 · {labels(design)[key]}",
            begin + int(j * span / len(P["experiments"])),
        )
        original = compact(simulate(spec, tape))
        adverse = compact(
            simulate(ticket(key, design, fit, start, end, stress=True), tape), series=False
        )
        rows.append(dict(key=key, study=spec.model_dump(), result=original, stress=adverse))
    paired(rows)
    for row in rows:
        if row["key"] == "selected_shrunk":
            row["omissions"] = omit_one(
                tape, Mandate(**row["study"]), row["result"], progress, begin + span
            )
    return rows


def month_vector(stats):
    return np.array(
        [float(x) for y in reversed(stats["years"]) for x in y["months"] if x is not None]
    )


def omit_one(tape, study, original, progress, step):
    """Post-hoc sensitivity only. Never train or select with the resulting deltas."""
    factors = study.selector.factors
    changes = []
    results = {}
    for f in factors:
        progress("移除 " + CATALOG[f.field][0] + " 后重放", step)
        kept = [item for item in factors if item.field != f.field]
        old = np.asarray([float(item.weight) for item in kept])
        weights = allocate(old / old.sum())
        alternative = study.model_dump()
        alternative["selector"]["factors"] = [
            dict(field=item.field, weight=w, direction=item.direction)
            for item, w in zip(kept, weights, strict=True)
        ]
        alternative["name"] = "移除" + CATALOG[f.field][0]
        alt = Mandate(**alternative)
        result = compact(simulate(alt, tape))
        diff = month_vector(original) - month_vector(result)
        changes.append(diff)
        results[f.field] = dict(
            study=alt.model_dump(),
            run_id=result["run_id"],
            without=result["return_pct"],
            drawdown=result["max_drawdown"],
            cost=result["trade_cost"],
            added=finite(original["return_pct"] - result["return_pct"]),
            mean=finite(diff.mean()),
            wins=int((diff > 0).sum()),
        )
    opts = P["confidence"]
    stats = bootstrap(
        np.column_stack(changes), seed=opts["seed"], draws=opts["draws"], block=opts["block"]
    )
    for j, record in enumerate(results.values()):
        record.update(zip(("low", "high", "p", "q", "by"), map(finite, stats[j]), strict=True))
    return results


def paired(rows):
    # Joint resampling of aligned monthly active returns. Intervals describe sampling
    # uncertainty relative to the benchmark, not path-independent CAGR differences.
    monthly = np.column_stack([month_vector(row["result"]) for row in rows])
    cfg = P["confidence"]
    for key, target in (("benchmark", "excess"), ("selected_equal", "vs_equal")):
        j = next((i for i, r in enumerate(rows) if r["key"] == key), None)
        if j is None:
            continue
        active = monthly - monthly[:, j, None]
        bounds = bootstrap(active, seed=cfg["seed"], draws=cfg["draws"], block=cfg["block"])
        for i, row in enumerate(rows):
            if i != j:
                row["result"][target] = dict(
                    mean=finite(active[:, i].mean()),
                    low=finite(bounds[i, 0]),
                    high=finite(bounds[i, 1]),
                    wins=int((active[:, i] > 0).sum()),
                )


def rolling(tape, design, panel, progress):
    """Each year's estimator is rebuilt on a prefix with no outcome from December or later."""
    results = []
    for year in range(design.validation.year, design.end.year + 1):
        start = date(year, 1, 1)
        end = min(date(year, 12, 31), design.end, tape.dates[-1])
        progress(
            f"逐年向前验证 · {year}",
            84
            + int(
                10
                * (year - design.validation.year)
                / (design.end.year + 1 - design.validation.year)
            ),
        )
        training = panel.prior(start)
        fit = train(training, design)
        if fit["through"] >= start.isoformat():
            raise Problem("训练数据越过调仓时点")
        tested = {}
        for name in ("benchmark", "selected_equal", "selected_shrunk", "mixed_shrunk"):
            spec = ticket(name, design, fit, start, end)
            if spec:
                run = simulate(spec, tape)
                tested[name] = compact(run, series=False)
        results.append(
            dict(
                year=year,
                through=fit["through"],
                fields=fit["fields"],
                weights=fit["shrunk"],
                equal=fit["equal"],
                fallback=fit["fallback"],
                tested=tested,
            )
        )
    return results


def refits(design, folds, key):
    """Rebuild scheduled selectors from the dated, expanding fits. No gap filling."""
    if key not in ("selected_shrunk", "selected_equal", "mixed_shrunk"):
        return None
    yearly = {}
    for f in folds:
        y = f["year"]
        if date.fromisoformat(f["through"]) >= date(y - 1, 12, 1):
            raise Problem("年度重估未留出完整隔离月")
        fit = dict(fields=f["fields"], shrunk=f["weights"], equal=f["equal"])
        order = ticket(key, design, fit, design.validation, design.end)
        if order is None:
            raise Problem("年度入选不足两项，无法连续建仓")
        yearly[y] = order.selector.factors
    return yearly


def continuous(tape, design, fit, folds, progress):
    """Exploratory extension after the original independent-year test. Do not rank or retune."""
    rows = []
    enough = all(len(f["fields"]) >= 2 for f in folds)
    for j, key in enumerate(
        ("benchmark", "four_etfs", "selected_equal", "selected_shrunk", "mixed_shrunk")
    ):
        if j >= 2 and not enough:
            continue
        progress(f"跨年连续持仓 · {labels(design)[key]}", 94 + j)
        end = min(design.end, tape.dates[-1])
        study = ticket(key, design, fit, design.validation, end)
        if study is None:
            continue
        stress = ticket(key, design, fit, design.validation, end, stress=True)
        schedule = refits(design, folds, key)
        result = compact(simulate(study, tape, yearly=schedule))
        adverse = compact(simulate(stress, tape, yearly=schedule), series=False)
        frozen = compact(simulate(study, tape), series=False) if schedule else None
        rows.append(
            dict(key=key, study=study.model_dump(), result=result, stress=adverse, frozen=frozen)
        )
    paired(rows)
    return rows


def phases(panel, design):
    train_set = panel.prior(design.validation)
    through = panel.prior(design.holdout)
    val_set = through.take([p["entry"] >= design.validation.isoformat() for p in through.periods])
    hold = panel.take([p["entry"] >= design.holdout.isoformat() for p in panel.periods])
    return {"train": train_set, "validation": val_set, "holdout": hold}


def evidence(data):
    result = {}
    for name, sample in data.items():
        result[name] = {
            "raw": summarize(sample.periods, sample.raw),
            "adjusted": summarize(sample.periods, sample.adjusted),
            "from_day": sample.periods[0]["entry"],
            "through": sample.periods[-1]["end"],
            "months": len(sample.periods),
        }
    for source in ("raw", "adjusted"):
        for key in FIELDS:
            a, b, c = (result[phase][source][key] for phase in ("train", "validation", "holdout"))
            c["confirmed"] = (
                all((v["ic"] or 0) > 0 for v in (a, b, c))
                and (c["spread"] or 0) > 0
                and c["q"] is not None
                and c["q"] <= P["confidence"]["fdr"]
            )
    return result


def present_periods(panel, data):
    inside = {p["entry"]: name for name, section in data.items() for p in section.periods}
    rows = []
    for p, r, a in zip(panel.periods, panel.raw, panel.adjusted, strict=True):

        def pack(m):
            return [finite(v, 5) for v in m]

        rows.append(
            dict(
                **p,
                phase=inside.get(p["entry"], "gap"),
                raw_ic=pack(r[:, IC]),
                ic=pack(a[:, IC]),
                raw_spread=pack(r[:, SPREAD]),
                spread=pack(a[:, SPREAD]),
                raw_n=r[:, NAMES].astype(int).tolist(),
                n=a[:, NAMES].astype(int).tolist(),
            )
        )
    return rows


def key_for(tape, design):
    return hashlib.sha256(
        dump(
            [tape.fingerprint, INDUSTRY_SHA, P, CATALOG, ENGINE, VERSION, design.model_dump()]
        ).encode()
    ).hexdigest()


def analyze(tape, design: Design, panel, progress=lambda *_: None):
    from .neutral import archive

    progress("仅用训练段去重、计算权重", 61)
    data = phases(panel, design)
    fit = train(data["train"], design)
    frozen = hashlib.sha256(dump([design.model_dump(), fit]).encode()).hexdigest()
    progress("分块抽样，校正 60 项同时检验", 63)
    evidence_table = evidence(data)
    portfolios = {}
    for index, name in enumerate(("validation", "holdout")):
        start = design.validation if not index else design.holdout
        end = date.fromisoformat(evidence_table[name]["through"])
        portfolios[name] = simulate_set(tape, design, fit, start, end, progress, 65 + index * 9, 9)
    folds = rolling(tape, design, panel, progress)
    return dict(
        version=VERSION,
        protocol=P["version"],
        id=key_for(tape, design),
        fingerprint=tape.fingerprint,
        frozen=frozen,
        industry_sha=INDUSTRY_SHA,
        design=design.model_dump(),
        fields=FIELDS,
        labels=labels(design),
        standard=design == Design(),
        fit=fit,
        phases=evidence_table,
        periods=present_periods(panel, data),
        portfolios=portfolios,
        folds=folds,
        continuous=continuous(tape, design, fit, folds, progress),
        sources=[t[0] for t in archive()[1] if t[0]["issued"] < panel.periods[-1]["signal"]],
    )
