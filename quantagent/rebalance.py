"""Per-strategy monthly snapshots. No broker writes or invented transfers."""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict
from datetime import date, timedelta
from decimal import ROUND_DOWN
from decimal import Decimal as D
from typing import Annotated

from pydantic import Field

from .analytics import fx, rate_in_cny, ratio
from .db import Problem, audit, dump, now, rows, save_setting, setting, today
from .ledger import ZERO, Book, journal, money
from .memory import Note, create_note
from .strategy import (
    GOLD,
    Bucket,
    Route,
    StrategyId,
    Terms,
    check_target,
    checked,
    classic_targets,
    strategy,
    suffix,
    within_asset_band,
)
from .types import LISTED_ETF, Amount, Cash, Model, Pct, Unit


def split(total, targets=None):
    """Allocate integer cents by largest remainder with stable tie breaking."""
    targets = targets or classic_targets()
    cents = int(money(total) * 100)
    units = [divmod(cents * int(t.weight * 100), 10000) for t in targets]
    left = cents - sum(n for n, _ in units)
    winners = set(sorted(range(len(units)), key=lambda i: -units[i][1])[:left])
    return {t.key: D(units[i][0] + (i in winners)) / 100 for i, t in enumerate(targets)}


def amounts(values, cash, targets=None):
    targets = targets or classic_targets()
    if set(values) != {t.key for t in targets}:
        raise Problem("请提供当前策略全部配置项的市值，没有持仓请填 0")
    total = sum(values.values(), cash)
    if not total:
        raise Problem("可配置金额需大于零")
    parts = split(total, targets)
    return {
        "total": total,
        "cash": cash,
        "buckets": [
            {
                "key": t.key,
                "label": t.label,
                "target_pct": t.weight,
                "target": parts[t.key],
                "value": values[t.key],
                "weight": ratio(values[t.key], total),
                "gap": parts[t.key] - values[t.key],
            }
            for t in targets
        ],
    }


def month_key(strategy_id, month):
    return f"month{suffix(strategy_id)}:{month}"


def quote_slot(strategy_id, month):
    return "plan-quotes/" + ("" if strategy_id == "main" else strategy_id + "/") + month


def rule(config, buckets, total):
    if config.mode == "band":
        if config.band_scope == "asset":
            eligible = [
                b["label"]
                for b in buckets
                if b["gap"]
                and not within_asset_band(b["value"], b["target"], total, config.band_pct)
            ]
            if not eligible:
                return (), f"各项偏离均小于 {config.band_pct.normalize():f} 个百分点，本期不调整。"
            return ("sell", "buy"), (
                f"仅对空仓或偏离达到 {config.band_pct.normalize():f} 个百分点的项目试算。"
                + "本期检查 "
                + "、".join(eligible)
                + "。"
            )
        # Use the exact fraction, not the rounded displayed weight.
        trigger = any(
            abs(b["value"] * 100 - total * b["target_pct"]) >= total * config.band_pct
            for b in buckets
        )
        if not trigger:
            return (), f"各项偏离均小于 {config.band_pct.normalize():f} 个百分点，本期不调整。"
        return (
            "sell",
            "buy",
        ), f"至少一项达到 {config.band_pct.normalize():f} 个百分点的偏离阈值，按目标权重再平衡。"
    if config.mode == "buy_only":
        return ("buy",), "仅用已分配现金补足低配项，优先处理差额较大的项目，不卖出。"
    return ("sell", "buy"), "按目标权重先卖后买，依赖卖出回款的买入需等待实际成交。"


def fee(route: Terms, value, currency):
    return (
        money(max(value * D(route.fee_bps) / 10000, D(route.min_fee)), currency) if value else ZERO
    )


def affordable(route: Terms, unit_price, quantity, cash, currency):
    """Largest number of whole lots within both the target gap and fee-inclusive cash."""
    low, high = 0, int(quantity // route.lot)
    while low < high:
        mid = (low + high + 1) // 2
        amount = money(mid * route.lot * unit_price, currency)
        if amount + fee(route, amount, currency) <= cash:
            low = mid
        else:
            high = mid - 1
    return low * route.lot


ListedCode = Annotated[str, Field(pattern=f"^{LISTED_ETF}$")]


class TrialItem(Model):
    key: Bucket
    symbol: ListedCode | None = None
    price: Unit | None = None


class LotTrial(Model):
    strategy_id: StrategyId
    version: int = Field(ge=0)
    capital: Amount
    fee_bps: Pct = D(0)
    min_fee: Cash = D(0)
    items: list[TrialItem] = Field(min_length=1, max_length=12)


def lots(config, case: LotTrial):
    """Initial investment only. Each slice pays its own fees and retains its own change."""
    if config.version != case.version or config.id != case.strategy_id:
        raise Problem("策略配置已更新，请重新打开试算")
    terms = Terms(lot=100, fee_bps=case.fee_bps, min_fee=case.min_fee)
    budgets = split(case.capital, config.targets)
    items = {item.key: item for item in case.items}
    if items.keys() != budgets.keys() or len(items) != len(case.items):
        raise Problem("请逐项填写当前策略，目标不能重复")
    codes = set()
    filled = []
    cost = charges = reserved = ZERO
    for t in config.targets:
        item = items[t.key]
        budget = budgets[t.key]
        if item.symbol:
            check_target(t, item.symbol)
            if item.symbol in codes:
                raise Problem("试算中每只 ETF 只能使用一次")
            codes.add(item.symbol)
        price = item.price
        if price is not None and (not item.symbol or price * 1000 != int(price * 1000)):
            raise Problem("请填写沪深 ETF 代码，单价最多保留三位小数")
        if price is None:
            qty = gross = ZERO
            reserved += budget
        else:
            qty = affordable(terms, price, budget // price, budget, "CNY")
            gross = money(qty * price)
        commission = fee(terms, gross, "CNY")
        cost += gross
        charges += commission
        filled.append(
            {
                "key": t.key,
                "symbol": item.symbol,
                "price": price,
                "target": budget,
                "lot_cost": money(price * terms.lot) if price else None,
                "quantity": qty,
                "gross": gross,
                "fee": commission,
                "weight": ratio(gross, case.capital),
                "cash": budget - gross - commission,
            }
        )
    return {
        "capital": case.capital,
        "gross": cost,
        "fee": charges,
        "reserved": reserved,
        "cash": case.capital - cost - charges,
        "rows": filled,
    }


def quote_book(c, asof):
    b = Book.load(c)
    splits = {}
    for entry in journal(c, asof):
        b.apply(entry)
        if entry["kind"] == "split":
            splits[entry["symbol"]] = entry["day"]
    for mark in rows(
        c,
        """SELECT * FROM (SELECT m.*,row_number() OVER(
            PARTITION BY symbol ORDER BY day DESC,manual DESC,id DESC) rn
            FROM marks m WHERE day<=? AND voided IS NULL) WHERE rn=1""",
        (asof.isoformat(),),
    ):
        if splits.get(mark["symbol"], "") > mark["day"]:
            continue
        old = b.prices.get(mark["symbol"])
        if not old or old["day"] <= mark["day"]:
            b.prices[mark["symbol"]] = mark
    return b


def remaining_cash(book, funds, cutoff):
    """Total ledger cash after the plan, including money excluded from rebalancing."""
    result = ZERO
    for key, account in book.accounts.items():
        balance = book.cash[key]
        if (fund := funds.get(key)) is not None:
            balance += fund["remaining"] - fund["start"]
        if balance == 0:
            continue
        currency = account["currency"]
        if currency != "CNY" and book.prices.get("FX." + currency, {}).get("day", "") < cutoff:
            return None
        result += rate_in_cny(balance, fx(book, currency))
    return result


def calculate(c, asof: date | None = None, *, config=None, book=None):
    asof = asof or today()
    conf = config or strategy(c)
    statuses = checked(c, conf, asof)
    b = book or quote_book(c, asof)
    missing = []
    missing_quotes = []
    warnings = []
    by_bucket = defaultdict(list)
    cash = {}
    funds = {}
    actual = {t.key: ZERO for t in conf.targets}
    allocation = {ch.account: ch.cash_pct for ch in conf.channels}
    cutoff = (asof - timedelta(days=5)).isoformat()
    total_cash = ZERO
    if not conf.channels:
        missing.append("选择参与调仓的账户")
    for key, info in statuses.items():
        acc = b.accounts[key]
        cur = acc["currency"]
        label = acc["name"]
        checked_row = info["statement"]
        if info["status"] != "confirmed":
            reason = {
                "pending": "尚未核对",
                "changed": "流水有变动，请重新核对",
                "stale": "请更新本月持仓和可用资金",
            }[info["status"]]
            missing.append(f"{label} · {reason}")
        factor = fx(b, cur)
        if cur != "CNY" and (not factor or b.prices["FX." + cur]["day"] < cutoff):
            missing.append(cur + " 缺少近期人民币参考汇率")
        usable = min(D(checked_row["available_cash"]), b.cash[key]) if checked_row else ZERO
        usable = (usable * allocation[key] / 100).quantize(
            D(1) if cur == "JPY" else D(".01"), rounding=ROUND_DOWN
        )
        funds[key] = {
            "cash_pct": allocation[key],
            "account": key,
            "name": label,
            "currency": cur,
            "rate": factor,
            "start": usable,
            "sales": ZERO,
            "buys": ZERO,
            "fees": ZERO,
            "remaining": usable,
            "fx_quote": b.prices.get("FX." + cur),
        }
        cash[key] = usable
        total_cash += rate_in_cny(usable, factor) or ZERO
    for route in conf.routes:
        a, s, k = route.account, route.symbol, route.bucket
        info = statuses[a]
        account = b.accounts[a]
        q = b.prices.get(s)
        factor = funds[a]["rate"]
        position = b.positions[a, s]
        row = next(
            (p for p in (info["statement"] or {}).get("positions", []) if p["symbol"] == s), {}
        )
        available = min(position.quantity, D(row.get("available", 0)))
        bid = D(q["price"]) if q else None
        ask = bid if s != GOLD else (D(row["ask"]) if row.get("ask") else None)
        if (not q or q["day"] < cutoff or q.get("entry_id")) and info["status"] == "confirmed":
            missing.append(f"{s} · 需要近期独立报价")
            if s != GOLD:
                missing_quotes.append(s)
        if s == GOLD and q and info["status"] == "confirmed":
            if (
                not row.get("price")
                or D(row["price"]) != bid
                or q["day"] != info["statement"]["day"]
                or info["statement"]["day"] != asof.isoformat()
            ):
                missing.append("请核对今日京东黄金兴业银行的赎回价和买入价")
        if info["status"] == "confirmed" and (not row or D(row["quantity"]) != position.quantity):
            missing.append(f"{s} · 份额与对账单不同")
        value = (
            rate_in_cny(money(position.quantity * bid, account["currency"]), factor)
            if bid
            else (ZERO if not position.quantity else None)
        )
        actual[k] += value or ZERO
        by_bucket[k].append(
            {
                "rule": route.model_dump(),
                "account": a,
                "name": account["name"],
                "symbol": s,
                "quantity": position.quantity,
                "available": available,
                "quote": q,
                "bid": bid,
                "ask": ask,
                "rate": factor,
                "currency": account["currency"],
                "value": value,
            }
        )
    for target in conf.targets:
        if target.us_treasury:
            for holding in by_bucket[target.key]:
                if holding["symbol"].endswith((".SH", ".SZ")):
                    warnings.append(
                        f"{holding['symbol']} · 尚未核实跟踪美国国债指数。仅按输入试算，请先查阅基金合同。"
                    )
        if not by_bucket[target.key]:
            missing.append(
                f"{target.label} · {'核对账户' if target.kind == 'deposit' else '绑定代码和账户'}"
            )
    total = sum(actual.values(), total_cash)
    if not missing and total == 0:
        missing.append("还没有纳入资金，请核对可用现金或持仓")
    complete = not missing
    targets = split(total if complete else conf.capital, conf.targets)
    buckets = []
    for target in conf.targets:
        k, label = target.key, target.label
        current = actual[k] if complete else None
        buckets.append(
            {
                "key": k,
                "label": label,
                "target": targets[k],
                "target_pct": target.weight,
                "value": current,
                "weight": ratio(current, total) if complete else None,
                "gap": targets[k] - current if complete else None,
                "instruments": by_bucket[k],
                "planned": ZERO,
                "residual": targets[k] - current if complete else None,
            }
        )
    orders = []
    directions, reason = rule(conf, buckets, total) if complete else ((), "")
    if directions:
        # Sales before purchases. Sale proceeds remain in the same account and must
        # actually settle before a dependent buy can be considered.
        for direction in directions:

            def priority(v, side=direction):
                # Preserve cash for sleeves that cannot be bought elsewhere.
                alternatives = len(
                    {
                        i["account"]
                        for i in v["instruments"]
                        if i["rule"]["lot"] and i["ask"] and cash[i["account"]] > 0
                    }
                )
                return (alternatives if side == "buy" else 0, -abs(v["gap"]))

            for row in sorted(buckets, key=priority):
                if conf.band_scope == "asset" and within_asset_band(
                    row["value"], row["target"], total, conf.band_pct
                ):
                    continue
                remain = row["residual"]
                if (direction == "sell" and remain >= 0) or (direction == "buy" and remain <= 0):
                    continue
                instruments = (
                    sorted(row["instruments"], key=lambda v: -v["value"])
                    if direction == "sell"
                    else row["instruments"]
                )
                constraint = None
                for item in instruments:
                    r = Route.model_validate(item["rule"])
                    a, s, cur = r.account, r.symbol, item["currency"]
                    unit = item["ask"] if direction == "buy" else item["bid"]
                    if not unit or not r.lot:
                        warnings.append(
                            f"{s} · 缺少{'买入价' if not unit else '经核对的交易单位'}，仅列金额差"
                        )
                        continue
                    # Target change in redeemed/marked value; buy spends the ask.
                    per_lot = r.lot * item["bid"] * item["rate"]
                    qty = (abs(remain) // per_lot) * r.lot
                    if qty == 0:
                        continue
                    if direction == "sell":
                        qty = min(qty, (item["available"] // r.lot) * r.lot)
                    else:
                        if len(instruments) == 1:
                            desired = money(qty * unit, cur)
                            required = desired + fee(r, desired, cur)
                            if desired < r.min_buy:
                                constraint = f"{s} · 按交易单位取整后低于起购金额"
                            elif required > cash[a]:
                                delta = required - cash[a]
                                constraint = (
                                    f"{row['label']} · {item['name']} 按交易单位补足目标"
                                    f"还差 {delta:,.2f} {cur}（含预计费用），未跨账户调款"
                                )
                        qty = affordable(r, unit, qty, cash[a], cur)
                    gross = money(qty * unit, cur)
                    cost = fee(r, gross, cur)
                    if not gross or (direction == "sell" and cost >= gross):
                        continue
                    if direction == "buy" and gross < r.min_buy:
                        if not constraint:
                            warnings.append(f"{s} · 金额低于已设置的起购门槛")
                        continue
                    fund = funds[a]
                    sign = 1 if direction == "buy" else -1
                    change = money(qty * item["bid"] * item["rate"]) * sign
                    if change == 0:
                        continue
                    cash[a] -= gross * sign + cost
                    fund["remaining"] = cash[a]
                    fund["fees"] += cost
                    fund["buys" if direction == "buy" else "sales"] += gross
                    dependent = direction == "buy" and fund["buys"] + fund["fees"] > fund["start"]
                    orders.append(
                        {
                            "side": direction,
                            "bucket": r.bucket,
                            "account": a,
                            "name": item["name"],
                            "symbol": s,
                            "quantity": qty,
                            "unit": "克" if s == GOLD else "份",
                            "price": unit,
                            "currency": cur,
                            "amount": gross,
                            "fee": cost,
                            "day": item["quote"]["day"],
                            "depends_on_sales": dependent,
                            "change": change,
                        }
                    )
                    row["planned"] += change
                    remain -= change
                    row["residual"] = remain
                    if (direction == "sell" and remain >= 0) or (
                        direction == "buy" and remain <= 0
                    ):
                        break
                lots = [
                    v["bid"] * v["rate"] * v["rule"]["lot"] for v in instruments if v["rule"]["lot"]
                ]
                if constraint:
                    warnings.append(constraint)
                elif (
                    lots
                    and abs(remain) >= min(lots)
                    and (direction == "sell" or any(i["ask"] for i in instruments))
                ):
                    limit_reason = (
                        "可卖份额有限或需复核交易限制"
                        if direction == "sell"
                        else "本账户资金或起购条件不足，未跨账户调款"
                    )
                    warnings.append(f"{row['label']} · {limit_reason}")
    projected = remaining_cash(b, funds, cutoff) if complete else None
    reserve = D(setting(c, "policy", {}).get("reserve") or 0)
    if complete and reserve:
        if projected is None:
            warnings.append("部分账户缺少近期参考汇率，无法核对调仓后的全账本现金储备。")
        elif projected < reserve:
            warnings.append(
                f"调仓后全账本现金预计 ¥{projected:,.2f}，低于储备线 ¥{reserve:,.2f}。"
                "请减少纳入调仓的可用现金或重新核对储备目标。"
            )
    result = {
        "strategy_id": conf.id,
        "strategy_name": conf.name,
        "mode": conf.mode,
        **(
            {"band_scope": conf.band_scope, "band_pct": conf.band_pct}
            if conf.band_scope == "asset"
            else {}
        ),
        "reason": reason,
        "quote_slot": quote_slot(conf.id, asof.strftime("%Y-%m")),
        "projected_cash": projected,
        "reserve": reserve or None,
        "asof": asof.isoformat(),
        "budget": conf.capital,
        "total": total if complete else None,
        "cash": total_cash if complete else None,
        "buckets": buckets,
        "orders": orders,
        "funds": list(funds.values()) if complete else [],
        "missing": list(dict.fromkeys(missing)),
        **({"missing_quotes": list(dict.fromkeys(missing_quotes))} if missing_quotes else {}),
        "warnings": list(dict.fromkeys(warnings)),
        "status": "waiting"
        if missing
        else ("limited" if warnings else "ready" if orders else "balanced"),
        "live": False,
        "month": asof.strftime("%Y-%m"),
    }
    result["revision"] = hashlib.sha256(
        dump([result, conf.model_dump(), statuses]).encode()
    ).hexdigest()
    return result


def monthly(c, asof=None, force=False, *, config=None, book=None):
    """Coalesce missed periods. Freeze a reviewed decision; never repeat it in that month."""
    asof = asof or today()
    cfg = config or strategy(c)
    month = asof.strftime("%Y-%m")
    key = month_key(cfg.id, month)
    previous = setting(c, key)
    if previous and previous["closed"]:
        return previous
    if not cfg.enabled or (not force and (asof.day < cfg.day_of_month or not cfg.channels)):
        return previous
    plan = calculate(c, asof, config=cfg, book=book)
    if previous and plan["revision"] == previous["plan"]["revision"]:
        return previous
    record = {
        "created": previous["created"] if previous else now(),
        "updated": now(),
        "plan": plan,
        "closed": None,
        "note": None,
    }
    save_setting(c, key, record)
    if not previous:
        audit(c, "month.open", {"month": month, "strategy_id": cfg.id})
    return record


def close_month(c, revision, note, *, remember=False, strategy_id="main"):
    cfg = strategy(c, strategy_id)
    if not cfg.enabled:
        raise Problem("暂停或已归档的策略仅供试算，不能复核")
    plan = calculate(c, config=cfg)
    key = month_key(cfg.id, plan["month"])
    if plan["revision"] != revision:
        raise Problem("持仓、策略或报价发生变化，请重新核对")
    record = monthly(c, force=True, config=cfg)
    if record["closed"]:
        raise Problem("本月已复核")
    if plan["missing"]:
        raise Problem("账户资料不完整，不能完成本月复核")
    if c.execute(
        """SELECT 1 FROM runs WHERE state IN ('queued','running','cancelling')
        AND (slot=? OR (json_extract(request,'$.mode')='sync'
          AND json_extract(request,'$.plan_only')=1 AND json_extract(request,'$.strategy_id')=?))""",
        (plan["quote_slot"], cfg.id),
    ).fetchone():
        raise Problem("月度行情还在更新，请稍后重新核对")
    if remember:
        if not note.strip():
            raise Problem("请填写需要在下月复核的决定")
        due = (date.fromisoformat(plan["asof"]).replace(day=1) + timedelta(days=32)).replace(
            day=cfg.day_of_month
        )
        record["decision_id"] = create_note(
            c,
            Note(kind="decision", content=note, review=due),
            month=plan["month"],
            strategy_id=cfg.id,
            strategy_name=cfg.name,
        )
    record.update({"closed": now(), "note": note})
    save_setting(c, key, record)
    audit(c, "month.review", {"month": plan["month"], "strategy_id": cfg.id})
    return record


def record_fill(c, month, revision, key, entry, *, strategy_id="main"):
    """Link a user-recorded execution to an immutable snapshot. No order submission."""
    ref = month_key(strategy_id, month)
    record = setting(c, ref)
    if not record or not record["closed"] or record["plan"]["revision"] != revision:
        raise Problem("请从已经复核的月度清单记录成交")
    if entry.day.isoformat() < record["plan"]["asof"]:
        raise Problem("实际成交日期早于这份调仓清单，请单独记账")
    match = next(
        (
            o
            for o in record["plan"]["orders"]
            if o["account"] == entry.account
            and o["symbol"] == entry.symbol
            and o["side"] == entry.kind
        ),
        None,
    )
    if not match:
        raise Problem("请核对原清单的账户、方向和标的，其他流水请单独记账")
    links = record.setdefault("entry_ids", [])
    if key in links:
        return
    if any(
        key in json.loads(row[0]).get("entry_ids", [])
        for row in c.execute(
            "SELECT value FROM settings WHERE key LIKE 'month:%' AND key!=?", (ref,)
        )
    ):
        raise Problem("此成交已关联其他月份或策略")
    links.append(key)
    save_setting(c, ref, record)
    audit(c, "month.fill", {"month": month, "entry": key, "strategy_id": strategy_id})


def progress(c, record):
    links = record.get("entry_ids", [])
    if not links:
        return record
    filled = defaultdict(lambda: {"quantity": ZERO, "gross": ZERO, "fees": ZERO, "count": 0})
    for item in rows(
        c,
        """SELECT e.*,a.currency FROM entries e JOIN accounts a ON a.id=e.account
              WHERE e.id IN (SELECT value FROM json_each(?)) AND voided IS NULL""",
        (dump(links),),
    ):
        value = filled[f"{item['account']}:{item['symbol']}"]
        value["quantity"] += D(item["quantity"])
        value["gross"] += money(D(item["quantity"]) * D(item["price"]), item["currency"])
        value["fees"] += D(item["fee"])
        value["count"] += 1
    return record | {"filled": dict(filled)}


def history(c, strategy_id="main"):
    return [
        progress(c, json.loads(row[0]))
        for row in c.execute(
            "SELECT value FROM settings WHERE key GLOB ? ORDER BY key DESC LIMIT 36",
            (month_key(strategy_id, "????-??"),),
        )
    ]
