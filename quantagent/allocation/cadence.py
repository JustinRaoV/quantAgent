"""Compare three independently funded plans on one snapshot. No remote I/O or ledger access."""

from __future__ import annotations

from collections import Counter
from typing import Literal

from ..backtest import simulate
from ..db import Problem
from ..equity.broker import anniversary
from ..history import History
from . import practice
from .four_assets import BASKET, Budget, Cadence, fixed_rule

Source = Literal["auto", "sample", "local"]
LABELS: dict[Cadence, str] = {
    "monthly": "每月调仓",
    "quarterly": "每季度调仓",
    "hold": "买入持有",
}


def window(snapshot, years: int):
    # Exclude the first bar of each fund. Every opening ticket needs a prior close.
    common = set.intersection(
        *({b.day for b in series.bars[1:]} for series, _ in snapshot.values())
    )
    if len(common) < 2:
        raise Problem("所选 ETF 的共同交易日不足，需有建仓前收盘价和至少两个共同交易日。")
    first, last = min(common), max(common)
    spans = [k for k in (1, 3, 5) if anniversary(last, -12 * k) >= first]
    if years and years not in spans:
        raise Problem(f"所选 ETF 仅能共同覆盖 {first} 至 {last}，请选择可用区间。")
    start = anniversary(last, -12 * years) if years else first
    return min(day for day in common if day >= start), last, spans


def compare(
    prices: History,
    source: Source = "auto",
    years: int = 0,
    *,
    preview: bool = False,
    budget: Budget | None = None,
):
    if years not in (0, 1, 3, 5):
        raise Problem("对照区间可选全部、1 年、3 年或 5 年。")
    # Developer sample files must never be presented as real market history.
    if preview and source == "local":
        raise Problem("合成行情预览不能作为历史对照。")
    budget = budget or Budget()
    snapshot, missing = {}, []
    if not preview and source != "sample":
        for (symbol, _), weight in zip(BASKET, budget.weights, strict=True):
            if not weight:
                continue
            try:
                snapshot[symbol] = prices.get(symbol)
            except Problem as exc:
                missing.append({"symbol": symbol, "reason": str(exc)})
    if missing and source == "local":
        raise Problem("尚未备齐所选 ETF 的行情。" + missing[0]["reason"])
    synthetic = source == "sample" or preview or bool(missing)
    if synthetic:
        if years:
            raise Problem("离线练习仅支持完整的 24 个模拟月。")
        start, end, spans = practice.START, practice.END, []
        dataset = practice.Sample()
    else:
        start, end, spans = window(snapshot, years)
        dataset = snapshot

    days, sources, rows = [], [], []
    for key, label in LABELS.items():
        name = "四等份" if budget.weights == [25] * 4 else "自选配置"
        study = fixed_rule(f"{name} · {label}", key, budget.capital, budget.weights, start, end)
        result = simulate(study, dataset)
        actual = [item["day"] for item in result["curve"]]
        if days and days != actual:
            raise Problem("三种调仓规则的交易日不一致，未作比较。")
        days = actual
        if not synthetic:
            sources = result["sources"]
        stats = result["stats"]
        filled = {p["symbol"] for p in result["opening"]["positions"] if p["quantity"]}
        rows.append(
            {
                "key": key,
                "name": label,
                "study": None if synthetic else study.model_dump(mode="json"),
                "ending": stats["ending"],
                "gain": stats["return_pct"],
                "drawdown": stats["max_drawdown"],
                "cost": stats["trade_cost"],
                "count": stats["trade_count"],
                "constraints": dict(Counter(order["reason"] for order in result["unfilled"])),
                "opening_cash": result["opening"]["cash"],
                "unfunded": [
                    symbol
                    for (symbol, _), weight in zip(BASKET, budget.weights, strict=True)
                    if weight and symbol not in filled
                ],
                "curve": [[item["value"], item["drawdown"]] for item in result["curve"]],
            }
        )
    return {
        "synthetic": synthetic,
        "missing": missing,
        "sources": sources,
        **budget.model_dump(),
        "years": years,
        "spans": spans,
        "assets": [{"symbol": symbol, "name": name} for symbol, name in BASKET],
        "sessions": len(days),
        # A practice row has no calendar date or market fingerprint.
        "dates": [] if synthetic else days,
        "rows": rows,
    }
