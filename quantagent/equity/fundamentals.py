"""Cross-sectional accounting identities. All arrays come from a single as-of view."""

from __future__ import annotations

import json
from pathlib import Path

import numpy as np

from ..db import Problem

CATALOG = json.loads(Path(__file__).with_name("factors.json").read_text(encoding="utf-8"))
WINDOW = {
    "momentum20": 20,
    "momentum60": 60,
    "momentum120": 120,
    "momentum252_21": 252,
    "volatility60": 60,
    "drawdown120": 120,
    "dividend365": 0,
    "turnover20": 20,
    "sharpe120": 120,
    "trend120": 120,
}
FINANCIAL = set(CATALOG) - set(WINDOW)
VALUATION = {k for k in FINANCIAL if CATALOG[k][4] == "估值"}
PER_SHARE = {"sales": "sps", "cash": "ocfps", "equity": "bps", "revenue": "tps"}
LAST = {
    "roe",
    "net_margin",
    "op_margin",
    "eps",
    "sales_cost",
    "admin_cost",
    "finance_cost",
    "collection",
    "debt",
    "current",
    "quick",
    "cash_debt",
    "short_debt",
    "current_assets",
    "roa_ytd",
    "asset_turn",
}
TTM = {"pe_ttm": "parent", "ps_ttm": "sales", "pcf_ttm": "cash", "pe_core": "core"}
MARGINS = {
    "gross_margin": ("gross", "sales"),
    "parent_margin": ("parent", "sales"),
    "core_margin": ("core", "sales"),
    "cash_conversion": ("cash", "parent"),
    "cash_margin": ("cash", "sales"),
    "core_share": ("core", "parent"),
}
DIFFERENCE = {"margin_change": "gross_margin", "roe_change": "roe", "debt_change": "debt"}


def ratio(a, b, scale=100.0):
    return np.divide(a * scale, b, out=np.full(len(b), np.nan), where=b > 0)


def growth(a, b):
    return ratio(a - b, b)


def compute(view, field):
    """Accumulate labelled intermediate numbers only for a requested single-company audit."""

    def note(label, x):
        if view.components is not None:
            view.components[label] = float(x[0])
        return x

    v, t, q = view.value, view.total, view.single
    if field in LAST:
        return v(field)
    if field in DIFFERENCE:
        k = DIFFERENCE[field]
        return v(k) - v(k, 4)
    if field in VALUATION:
        cap = note("信号日总市值", view.market_value)
        if field == "market_cap":
            return cap / 1e8
        denom = v("equity") if field == "pb" else t(TTM[field])
        return ratio(cap, note("估值分母", denom), 1)
    if field in MARGINS:
        a, b = MARGINS[field]
        return ratio(note("滚动分子", t(a)), note("滚动分母", t(b)))
    if field.endswith("_cagr3"):
        key = field.split("_")[0]
        if key == "profit":
            key = "parent"
        end = note("本期滚动值", t(key))
        start = note("三年前滚动值", t(key, 12))
        return np.where(end > 0, 100 * (np.cbrt(ratio(end, start, 1)) - 1), np.nan)
    if field == "roe_stability":

        def earnings(lag):
            opening, closing = v("equity", lag + 4), v("equity", lag)
            avg = np.where((opening > 0) & (closing > 0), (opening + closing) / 2, np.nan)
            return note(f"回看 {lag // 4} 年滚动 ROE（%）", ratio(t("parent", lag), avg))

        return np.std([earnings(lag) for lag in (0, 4, 8)], axis=0, ddof=1)
    if field in {"roe_ttm", "core_roe", "accrual_equity"}:
        a, b = v("equity"), v("equity", 4)
        den = note("平均普通股净资产", np.where((a > 0) & (b > 0), (a + b) / 2, np.nan))
        num = t("core") if field == "core_roe" else t("parent")
        if field == "accrual_equity":
            num = num - t("cash")
        return ratio(note("滚动分子", num), den)
    if field.endswith("_yoy"):
        key = field.split("_")[1 if field.startswith("q_") else 0]
        key = "parent" if key == "profit" else key
        get = q if field.startswith("q_") else t if "_ttm_" in field else v
        return growth(note("本期", get(key)), note("去年同期", get(key, 4)))
    if field == "sales_acceleration":
        current = note("本季同比（%）", growth(q("sales"), q("sales", 4)))
        previous = note("上季同比（%）", growth(q("sales", 1), q("sales", 5)))
        return current - previous
    if field == "profitable_quarters":
        quarters = np.stack([note(f"回看 {lag} 季扣非净利", q("core", lag)) for lag in range(8)])
        return np.where(
            np.isfinite(quarters).all(axis=0), 100 * (quarters > 0).mean(axis=0), np.nan
        )
    raise Problem("无法识别的财务因子")


def calculate(view, field):
    with np.errstate(all="ignore"):
        result = compute(view, field)
        valid = np.isfinite(result)
        if field != "market_cap":
            valid &= view.fresh
        if field in VALUATION:
            valid &= view.market_value > 0
        return np.where(valid, result, np.nan)


def asof(tape, i, picks, max_age=240, *, trace=False, require_calendar=False):
    if getattr(tape, "financial", None) is None:
        raise Problem(
            getattr(tape, "financial_error", None)
            or "此规则使用基本面因子，请先在因子库同步历史财报"
        )
    return tape.financial.snapshot(
        tape, i, picks, max_age, trace=trace, require_calendar=require_calendar
    )
