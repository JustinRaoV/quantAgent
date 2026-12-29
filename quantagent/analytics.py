"""Calculate from the ledger and dated observations, never from agent output."""

from __future__ import annotations

from collections import defaultdict
from datetime import date
from decimal import Decimal as D

from .db import Problem, setting, today
from .ledger import ZERO, Book, journal, money, price_history
from .types import CATEGORIES, Policy, Scenario

HUNDRED = D(100)


def ratio(part, total):
    if total is None or part is None or total == 0:
        return None
    return (part * HUNDRED / total).quantize(D("0.000001"))


def irr(cashflows: dict[date, D]) -> D | None:
    """ACT/365 XIRR. Avoid ambiguous root selection for multiple sign changes."""
    series = sorted((d, value) for d, value in cashflows.items() if value)
    if len(series) < 2 or series[0][1] >= 0 or series[-1][1] <= 0:
        return None
    if (series[-1][0] - series[0][0]).days < 90:
        return None
    if any(x > 0 and y < 0 for (_, x), (_, y) in zip(series, series[1:], strict=False)):
        return None
    times = [((d - series[0][0]).days / 365, float(v)) for d, v in series]

    # Discount relative to the first cash flow for positive rates; last for negative
    # rates to avoid overflow even across very long histories.
    def npv(r):
        pivot = 0 if r >= 0 else times[-1][0]
        return sum(v * (1 + r) ** (pivot - t) for t, v in times)

    lo, hi = -0.999999, 10000.0
    if npv(lo) < 0 or npv(hi) > 0:
        return None
    for _ in range(90):
        mid = (lo + hi) / 2
        if npv(mid) > 0:
            lo = mid
        else:
            hi = mid
    return D(str((lo + hi) * 50)).quantize(D("0.000001"))


def fx(book: Book, currency: str):
    if currency == "CNY":
        return D(1)
    item = book.prices.get(f"FX.{currency}")
    return D(item["price"]) if item else None


def rate_in_cny(value, rate):
    if value == ZERO:
        return ZERO
    return money(value * rate) if value is not None and rate is not None else None


def quote_gap(quote, day: date, category):
    if not quote:
        return "missing"
    age = (day - date.fromisoformat(quote["day"])).days
    if age > (35 if category in ("bond", "wealth", "other") else 5):
        return "stale"
    if quote.get("entry_id"):
        return "trade"
    return None


def _valuation(book: Book, day: date, details=False):
    total = ZERO
    gaps = {}
    positions = []
    accounts = []
    cash_total = ZERO
    for a, acc in book.accounts.items():
        cur = acc["currency"]
        bal = book.cash[a]
        rate = fx(book, cur)
        quote = book.prices.get(f"FX.{cur}")
        cash = rate_in_cny(bal, rate)
        if cur != "CNY" and bal and (gap := quote_gap(quote, day, "fx")):
            gaps["FX." + cur] = gap
        if cash is not None:
            cash_total += cash
        total += cash or ZERO
        if details:
            accounts.append(
                acc
                | {
                    "cash": bal,
                    "cash_cny": cash,
                    "fx": rate,
                    "fx_mark": quote,
                    "income": book.income[a],
                    "fees": book.fees[a],
                    "value": cash,
                }
            )
    by_id = {row["id"]: row for row in accounts}
    for (a, s), lot in book.positions.items():
        if not lot.quantity:
            continue
        asset = book.assets[s]
        cur = asset["currency"]
        quote = book.prices.get(s)
        if gap := quote_gap(quote, day, asset["category"]):
            gaps[s] = gap
        if cur != "CNY" and (fx_gap := quote_gap(book.prices.get("FX." + cur), day, "fx")):
            gaps["FX." + cur] = fx_gap
        rate = fx(book, cur)
        local = money(lot.quantity * D(quote["price"]), cur) if quote else None
        value = rate_in_cny(local, rate)
        total += value or ZERO
        if details:
            acc = by_id[a]
            acc["value"] = (
                acc["value"] + value if value is not None and acc["value"] is not None else None
            )
            pnl = local - lot.basis if local is not None and lot.basis is not None else None
            positions.append(
                asset
                | {
                    "account": a,
                    "account_name": acc["name"],
                    "quantity": lot.quantity,
                    "basis": lot.basis,
                    "unrealized": pnl,
                    "realized": lot.realized,
                    "income": lot.income,
                    "local_value": local,
                    "value": value,
                    "quote": quote,
                    "fx": rate,
                    "gap": gap,
                    "return_pct": ratio(pnl, lot.basis),
                }
            )
    missing = "missing" in gaps.values()
    missing_cash = any(a["cash_cny"] is None for a in accounts)
    for p in positions:
        p["weight"] = ratio(p["value"], total) if not missing else None
    positions.sort(key=lambda p: -(p["value"] or 0))
    return {
        "value": None if missing else total,
        "priced": total,
        "gaps": gaps,
        "cash": None if missing_cash else cash_total,
        "accounts": accounts,
        "positions": positions,
    }


def portfolio(c, asof: date | None = None):
    end = asof or today()
    if end > today():
        raise Problem("不能估算未来持仓")
    book = Book.load(c)
    policy = Policy.model_validate(setting(c, "policy", {}))
    entries = journal(c, end)
    symbols = {e["symbol"] for e in entries if e["symbol"]}
    symbols.update("FX." + a["currency"] for a in book.accounts.values() if a["currency"] != "CNY")
    events, marks = defaultdict(list), defaultdict(list)
    for e in entries:
        events[e["day"]].append(e)
    for q in price_history(c, end, symbols):
        marks[q["day"]].append(q)
    first = entries[0]["day"] if entries else end.isoformat()
    days = sorted(set(events) | set(marks) | {end.isoformat()})
    net = ZERO
    previous = ZERO
    index = peak = D(1)
    max_dd = ZERO
    last_dd = ZERO
    performance_ok = True
    estimated = False
    flow_gaps = set()
    adjusted = None
    series = []
    cashflows = defaultdict(D)
    for ds in days:
        day = date.fromisoformat(ds)
        for q in marks[ds]:
            book.prices[q["symbol"]] = q
        if ds < first:
            continue
        inflow = outflow = ZERO
        for e in events[ds]:
            native = book.apply(e)
            if e["kind"] in ("balance", "holding"):
                adjusted = adjusted or ds
            if native:
                currency = book.accounts[e["account"]]["currency"]
                converted = rate_in_cny(native, fx(book, currency))
                if converted is None or (
                    currency != "CNY" and quote_gap(book.prices.get("FX." + currency), day, "fx")
                ):
                    flow_gaps.add(f"{ds} · FX.{currency}")
                    continue
                if converted >= 0:
                    inflow += converted
                else:
                    outflow -= converted
        final = day == end
        snapshot = _valuation(book, day, details=final)
        value = snapshot["value"]
        flow = inflow - outflow
        net += flow
        cashflows[day] -= flow
        if value is None or flow_gaps or adjusted:
            performance_ok = False
        if any(v in {"trade", "stale"} for v in snapshot["gaps"].values()):
            estimated = True
        if performance_ok:
            denom = previous + inflow
            if denom:
                index *= (value + outflow) / denom
            elif value + outflow:
                performance_ok = False
            peak = max(peak, index)
            last_dd = ratio(index - peak, peak)
            max_dd = min(max_dd, last_dd)
        previous = value
        if entries:
            series.append(
                {
                    "day": ds,
                    "value": value,
                    "net": net if not flow_gaps and not adjusted else None,
                    "flow": flow if not flow_gaps and not adjusted else None,
                    "twr": ratio(index - 1, 1) if performance_ok else None,
                    "drawdown": last_dd if performance_ok else None,
                    "estimated": bool(snapshot["gaps"]),
                }
            )
    if value is not None:
        cashflows[end] += value
    full = bool(entries) and not flow_gaps and not adjusted and value is not None
    valid = bool(entries) and performance_ok
    totals = defaultdict(D)
    weights = defaultdict(D)
    if value is not None:
        totals["cash"] = snapshot["cash"]
        for p in snapshot["positions"]:
            totals[p["category"]] += p["value"]
            weights[p["symbol"]] += p["value"]
    allocation = []
    for k, label in CATEGORIES.items():
        target = policy.targets.get(k, ZERO) if policy.targets else None
        actual = ratio(totals[k], value)
        if totals[k] or target:
            allocation.append(
                {
                    "category": k,
                    "label": label,
                    "value": totals[k] if value is not None else None,
                    "weight": actual,
                    "target": target,
                    "delta": actual - target if actual is not None and target is not None else None,
                    "gap": money(value * target / 100) - totals[k]
                    if target is not None and value is not None
                    else None,
                }
            )
    largest = max(weights, key=weights.get) if weights else None
    result = snapshot | {
        "asof": end.isoformat(),
        "start": first if entries else None,
        "count": len(entries),
        "currency": "CNY",
        "series": series,
        "net": net if not flow_gaps and not adjusted else None,
        "pnl": value - net if full else None,
        "twr": ratio(index - 1, 1) if valid else None,
        "irr": irr(cashflows) if full else None,
        "estimated": estimated,
        "flow_gaps": sorted(flow_gaps),
        "adjusted": adjusted,
        "max_drawdown": max_dd if valid else None,
        "drawdown": last_dd if valid else None,
        "allocation": sorted(allocation, key=lambda x: -(x["value"] or 0)),
        "largest": largest,
        "largest_weight": ratio(weights[largest], value) if largest else None,
        "policy": policy.model_dump(),
        "goal_pct": ratio(value, policy.goal) if policy.goal else None,
    }
    result["risks"] = risks(result, policy, weights, end)
    return result


def risks(snapshot, policy, weights, end):
    items = []

    def add(key, title, body, level="watch"):
        items.append({"key": key, "title": title, "body": body, "level": level})

    for key, gap in snapshot["gaps"].items():
        if gap == "missing":
            add(
                "price:" + key,
                f"{key} 缺少估值",
                "组合总额和权重已暂停计算，补齐报价或汇率后可恢复。",
                "high",
            )
        elif gap == "stale":
            add("price:" + key, f"{key} 估值已过期", "仍在沿用最近一次记录，请核对日期并更新。")
        else:
            add("price:" + key, f"{key} 待核对", "沿用成交价或期初估值，尚无独立报价。", "info")
    if snapshot["adjusted"]:
        add(
            "statement_gap",
            "对账更正影响收益",
            f"从 {snapshot['adjusted']} 起存在未明资金流，已暂停计算累计收益。可补录实际交易并撤销对应更正。",
            "info",
        )
    if snapshot["flow_gaps"]:
        add(
            "fx_history",
            "外部现金流缺少有效参考汇率",
            "、".join(snapshot["flow_gaps"][:4]) + "，请补录历史汇率。",
            "high",
        )
    if (
        snapshot["count"]
        and snapshot["cash"] is not None
        and policy.reserve
        and snapshot["cash"] < policy.reserve
    ):
        add(
            "reserve",
            "现金低于储备线",
            f"按当前折算，距离储备目标还差 ¥{policy.reserve - snapshot['cash']:,.2f}。",
            "high",
        )
    if policy.cap is not None and snapshot["value"]:
        for symbol, value in weights.items():
            pct = ratio(value, snapshot["value"])
            if pct > policy.cap:
                add(
                    "cap:" + symbol,
                    f"{symbol} 超出单项上限",
                    f"跨账户合计占 {pct:.2f}%，设置的上限为 {policy.cap:f}%。",
                    "high",
                )
    for a in snapshot["allocation"]:
        if a["delta"] is not None and abs(a["delta"]) > policy.tolerance:
            add(
                "drift:" + a["category"],
                f"{a['label']}偏离目标",
                f"当前 {a['weight']:.2f}%，目标 {a['target']:f}%，偏离 {a['delta']:+.2f} 个百分点。",
            )
    if (
        snapshot["drawdown"] is not None
        and policy.drawdown is not None
        and -snapshot["drawdown"] > policy.drawdown
    ):
        add(
            "drawdown",
            "组合回撤超过设定值",
            f"时间加权净值较峰值回撤 {-snapshot['drawdown']:.2f}%，设定值 {policy.drawdown:f}%。",
            "high",
        )
    for p in snapshot["positions"]:
        if p["maturity"]:
            n = (date.fromisoformat(p["maturity"]) - end).days
            if n <= 30:
                add(
                    f"maturity:{p['symbol']}:{p['account']}",
                    f"{p['name']} {'已到期' if n <= 0 else '即将到期'}",
                    f"{p['account_name']} · 到期日 {p['maturity']}，请核对到账与续期条款。",
                )
    if (
        policy.deadline
        and policy.goal
        and snapshot["value"] is not None
        and policy.deadline <= end
        and snapshot["value"] < policy.goal
    ):
        add(
            "goal",
            "目标日期已到",
            f"距离目标仍差 ¥{policy.goal - snapshot['value']:,.2f}，请复核计划。",
        )
    return items


def simulate(snapshot, scenario: Scenario):
    if snapshot["value"] is None or not snapshot["count"]:
        raise Problem("请先建账并补齐当前估值")
    amounts = defaultdict(D)
    changes = defaultdict(D)

    def include(category, cur, value):
        shock = scenario.shocks.get(category, ZERO)
        fx_shock = scenario.fx if cur != "CNY" else ZERO
        after = money(value * (1 + shock / 100) * (1 + fx_shock / 100))
        amounts[category] += after
        changes[category] += after - value

    for account in snapshot["accounts"]:
        include("cash", account["currency"], account["cash_cny"])
    for p in snapshot["positions"]:
        include(p["category"], p["currency"], p["value"])
    amounts["cash"] += scenario.contribution
    total = sum(amounts.values())
    diff = total - snapshot["value"] - scenario.contribution
    targets = snapshot["policy"]["targets"]
    return {
        "value": total,
        "change": diff,
        "change_pct": ratio(diff, snapshot["value"]),
        "contribution": scenario.contribution,
        "cash": amounts["cash"],
        "categories": [
            {
                "category": k,
                "label": v,
                "value": amounts[k],
                "change": changes[k],
                "gap": money(total * targets.get(k, ZERO) / 100) - amounts[k] if targets else None,
            }
            for k, v in CATEGORIES.items()
            if k in amounts or k in targets
        ],
        "estimated": bool(snapshot["gaps"]),
    }
