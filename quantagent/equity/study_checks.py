"""Read-only retrospective diagnostics for the ten frozen runs, never inputs to training."""

from itertools import combinations

import numpy as np

from quantagent.db import Problem
from quantagent.equity.inference import adjust, bootstrap, finite
from quantagent.equity.neutral import PROTOCOL

from .census import FIELDS, Design, scan
from .experiments import MAIN, evidence, key_for, phases

POOLS = {"main": "沪深主板", "all": "沪深全市场"}
VARIANTS = {
    "base": ("行业与市值", {}),
    "strict": ("严格披露日历", dict(require_calendar=True)),
    "industry": ("仅行业", dict(control="industry")),
    "size": ("仅市值", dict(control="size")),
    "raw": ("原始值", dict(control="none")),
}
VERSIONS = {"main": MAIN, "all": Design()}


def models():
    for scope, preset in VERSIONS.items():
        for name, (label, args) in VARIANTS.items():
            yield (
                scope,
                name,
                POOLS[scope] + " · " + label,
                Design(**{**preset.model_dump(), **args}),
            )


def signatures(tape):
    return {title: key_for(tape, design) for _, _, title, design in models()}


def crosscheck(tape, progress):
    """Rebuild the fixed comparison; no search and no exposure to any custom results."""
    settings = {}
    for i, (_, _, title, design) in enumerate(models()):

        def update(label, n, title=title, i=i):
            progress(f"{i + 1}/10 · {title} · {label}", 10 * i + min(9, n * 10 // 60))

        panel = scan(tape, design, update)
        parts = evidence(phases(panel, design))
        rows = {}
        for k in FIELDS:
            hold = parts["holdout"]["adjusted"][k]
            rows[k] = dict(
                train=parts["train"]["adjusted"][k]["ic"],
                val=parts["validation"]["adjusted"][k]["ic"],
                **{
                    k: hold[k]
                    for k in (
                        "ic",
                        "p",
                        "q",
                        "by",
                        "spread",
                        "confirmed",
                        "weighted",
                        "weighted_q",
                        "coverage",
                    )
                },
            )
        settings[title] = rows
    return dict(ids=signatures(tape), joint=conjunction(settings), rows=settings)


def conjunction(settings):
    """Union null: at least one setting has zero IC. Missing tests cannot reject.

    Taking max(p) does not need independent settings. Across factors we report
    both BH and BY. The sign, spread, and historical filters are shown separately.
    """
    fields = list(next(iter(settings.values())))
    if not all(set(row) == set(fields) for row in settings.values()):
        raise Problem("不同实验的因子目录不一致")
    out = {}
    for k in fields:
        cells = [s[k] for s in settings.values()]
        prob = np.array([c["p"] if c["p"] is not None else 1.0 for c in cells])
        weak = int(np.argmax(prob))
        out[k] = dict(
            p=float(prob[weak]),
            weakest=list(settings)[weak],
            passes=sum(bool(x["confirmed"]) for x in cells),
            conservative=sum(
                x["confirmed"] and x["by"] is not None and x["by"] <= 0.10 for x in cells
            ),
            n=sum(x["p"] is not None for x in cells),
            smallest=min(x["ic"] for x in cells)
            if all(x["ic"] is not None for x in cells)
            else None,
            sign=all(all((x[v] or 0) > 0 for v in ("train", "val", "ic", "spread")) for x in cells),
        )
    p = [v["p"] for v in out.values()]
    for f, bh, by in zip(fields, adjust(p), adjust(p, arbitrary=True), strict=True):
        out[f].update(q=finite(bh), by=finite(by))
    return out


def _path(item):
    calendar = []
    values = []
    for y in sorted(item["result"]["years"], key=lambda t: t["year"]):
        for month, x in enumerate(y["months"], 1):
            if x is not None:
                calendar.append((y["year"], month))
                values.append(float(x))
    return calendar, np.asarray(values)


def compare_pairs(rows):
    """Unique unordered pairs only, resampling the same months for each strategy."""
    data = {v["key"]: _path(v) for v in rows}
    calendar = next(iter(data.values()))[0]
    if (
        len(data) != len(rows)
        or len(set(calendar)) != len(calendar)
        or not all(v[0] == calendar for v in data.values())
    ):
        raise Problem("组合之间的逐月回报日历不一致")
    pairs = list(combinations(data, 2))
    # The presentation puts the alternative first and the reference second.
    active = np.column_stack([data[b][1] - data[a][1] for a, b in pairs])
    cfg = PROTOCOL["confidence"]
    out = bootstrap(active, seed=cfg["seed"], draws=cfg["draws"], block=cfg["block"])
    result = []
    for (a, b), obs, stats in zip(pairs, active.T, out, strict=True):
        x, y = data[a][1], data[b][1]
        corr = finite(np.corrcoef(x, y)[0, 1]) if x.std() > 1e-12 and y.std() > 1e-12 else None
        result.append(
            dict(
                key=b,
                other=a,
                n=len(obs),
                wins=int((obs > 0).sum()),
                ties=int((obs == 0).sum()),
                mean=finite(obs.mean()),
                corr=corr,
                **dict(zip(("low", "high", "p", "q", "by"), map(finite, stats), strict=True)),
            )
        )
    return result


def check_path(item):
    """Reconstruct endpoints, drawdowns, and month returns from the daily funded series."""
    t = item["result"]
    nav0 = float(item["study"]["capital"])
    series = t["curve"]
    if not series or series[0][0] != t["start"] or series[-1][0] != t["end"]:
        raise Problem("净值序列与交易区间不一致")
    days = [v[0] for v in series]
    if days != sorted(set(days)):
        raise Problem("净值日期重复或逆序")
    values = np.array([v[1] for v in series])
    draws = np.array([v[2] for v in series])
    cash = np.array([v[3] for v in series])
    if (
        not np.isfinite(values).all()
        or not np.isfinite(cash).all()
        or min(values) < 0
        or min(cash) < 0
    ):
        raise Problem("净值或现金异常")
    if abs(sum(t["costs"].values()) - t["trade_cost"]) > 0.005:
        raise Problem("交易费明细与汇总不一致")
    expected = (values / np.maximum.accumulate(np.r_[nav0, values])[1:] - 1) * 100
    if (
        not np.allclose(draws, expected, rtol=0, atol=0.000001)
        or abs(min(expected) - t["max_drawdown"]) > 0.000001
    ):
        raise Problem("每日回撤与重新计算的结果不一致")
    if (
        abs(t["ending"] - values[-1]) > 0.005
        or abs(t["return_pct"] - (values[-1] / nav0 - 1) * 100) > 0.000001
    ):
        raise Problem("期末资产与累计收益不一致")
    calendar, monthly = _path(item)
    ends = {(int(day[:4]), int(day[5:7])): v for day, v in zip(days, values, strict=True)}
    levels = np.r_[nav0, list(ends.values())]
    if calendar != list(ends) or not np.allclose(
        monthly, 100 * np.diff(levels) / levels[:-1], rtol=0, atol=0.000001
    ):
        raise Problem("逐月收益与月末净值不一致")
