"""Evidence available to the assistant for public stocks, independent of private instruments."""

from __future__ import annotations

import json
import re
from datetime import date
from statistics import median

from . import exchange, screen_series
from .db import Problem, today
from .research import fact

LABELS = {
    "stock_prices": "核对行情与回撤",
    "stock_earnings": "比较累计业绩与单季变化",
    "stock_peers": "对照同行估值与盈利",
}


def fmt(n, suffix="", scale=1, decimals=2):
    return "缺失" if n is None else f"{n / scale:,.{decimals}f}{suffix}"


def snapshot(store, symbols):
    with store.db() as db:
        if db is None:
            raise Problem("请先同步股票行情")
        items = store._entries(db.execute("SELECT * FROM security WHERE kind='stock'"))
        meta = store._meta(db)
        reports = {}
        for s in symbols:
            reports[s] = {
                p: json.loads(raw)
                for p, raw in db.execute(
                    "SELECT period,record FROM financial WHERE symbol=? ORDER BY period DESC LIMIT 17",
                    (s,),
                )
            }
    by_symbol = {r["symbol"]: r for r in items}
    if set(symbols) - by_symbol.keys():
        raise Problem("所选标的不在当前股票目录中")
    return [by_symbol[s] for s in symbols], items, reports, meta


def prices(row):
    name, code = row["name"], row["symbol"]
    if not row.get("at"):
        return [fact(f"{name} 缺少可核验快照。", "本机股票库", symbol=code, level="watch")]
    at = row["at"][:10]
    stale = (today() - date.fromisoformat(at)).days > 4
    value = row.get("amount")
    quantity = (
        fmt(value, " 亿", 1e8)
        if value and value >= 1e8
        else (fmt(value, " 万", 1e4) if value and value >= 1e4 else fmt(value))
    )
    mark = "有成交" if row.get("traded") else "无成交，沿用参考价"
    text = (
        f"{name} · {mark}。报价 {fmt(row.get('price'), decimals=3)} {row['currency']}，"
        f"成交额 {quantity} {row['currency']}，市盈率 {fmt(row.get('pe'))}，市净率 {fmt(row.get('pb'))}。"
    )
    if stale:
        text += "快照已超过 4 天。"
    if row.get("amountIssue"):
        text += "量额未通过核对。"
    links = screen_series.sources(row)
    result = [
        fact(
            text,
            "腾讯证券 · 行情快照",
            symbol=code,
            day=at,
            url=links["交易快照"],
            fetched=row.get("quoteRead"),
            level="watch" if stale or not row.get("traded") or row.get("amountIssue") else "info",
        )
    ]
    if row.get("blockVolume"):
        result.append(
            fact(
                f"{name} · 成交额含大宗交易 {fmt(row['blockAmount'], ' 万元', 1e4)}，"
                f"剔除后为 {fmt(row['auctionAmount'], ' 万元', 1e4)}。",
                "东方财富 · 大宗交易与收盘快照核对",
                symbol=code,
                day=at,
                url=links["大宗交易明细"],
                fetched=row.get("blockRead") or row["quoteRead"],
            )
        )
    if row.get("end"):
        result.append(
            fact(
                f"{name} · 近 20 个交易日收益 {fmt(row.get('r20'), '%')}。近 250 日收益 {fmt(row.get('r250'), '%')}，"
                f"最大回撤 {fmt(row.get('drawdown'), '%')}，年化波动 {fmt(row.get('volatility'), '%')}。",
                row.get("adjustSource", "新浪财经") + " · 前复权日线",
                symbol=code,
                day=row["end"],
                url=links.get("前复权因子") or links[f"前复权行情 {len(row['adjustLinks'])}"],
                fetched=row["historyRead"],
            )
        )
    return result


def earnings(row, history, meta):
    code, name = row["symbol"], row["name"]
    if not row.get("period"):
        return [fact(f"{name} 暂缺可核对的财报。", "本机股票库", symbol=code, level="watch")]
    end = row["period"]
    text = (
        f"{name} · {end} 累计营收 {fmt(row.get('sales'), ' 亿元', 1e8)}，同比 {fmt(row.get('salesGrowth'), '%')}。"
        f"归母净利 {fmt(row.get('profit'), ' 亿元', 1e8)}，同比 {fmt(row.get('profitGrowth'), '%')}。"
        f"加权 ROE {fmt(row.get('roe'), '%')}，每股经营现金流 {fmt(row.get('cashPerShare'), ' 元')}。"
    )
    fast = row.get("salesGrowth", 0) > 0 and row.get("profitGrowth", 0) < 0
    if fast:
        text += "营收增长、净利同比下滑，需复核利润率及非经常损益。"
    link = screen_series.sources(row)["业绩报表"]
    result = [
        fact(
            text,
            "东方财富 · 业绩报表（按公告日）",
            day=row["published"],
            symbol=code,
            fetched=meta.get("report"),
            url=link,
            level="watch" if fast or row.get("profit", 0) < 0 else "info",
        )
    ]

    # Never annualize an interim ROE or subtract growth percentages.
    def profit(period):
        current = history.get(period, {}).get("profit")
        if current is None or period.endswith("03-31"):
            return current
        previous = history.get(exchange.reporting_periods(period, 2)[1], {}).get("profit")
        return None if previous is None else current - previous

    prior = str(int(end[:4]) - 1) + end[4:]
    current, base = profit(end), profit(prior)
    if current is not None and base is not None:
        result.append(
            fact(
                f"{name} · {end} 单季归母净利 {fmt(current, ' 亿元', 1e8)}，去年同季 {fmt(base, ' 亿元', 1e8)}，"
                f"较去年同季变动 {fmt(current - base, ' 亿元', 1e8)}。按披露累计数还原，历史数可能经修订。",
                "东方财富 · 同期报表计算",
                symbol=code,
                day=row["published"],
                url=link,
                fetched=meta.get("quarters"),
            )
        )
    return result


def peers(row, items):
    industry = row.get("industry")
    if not industry:
        return []
    peers = [
        r
        for r in items
        if r.get("industry") == industry
        and r["symbol"] != row["symbol"]
        and r["currency"] == row["currency"]
    ]
    out = []
    for field, day_key, label, suffix in [
        ("pe", "at", "正市盈率", " 倍"),
        ("roe", "period", "累计加权 ROE", "%"),
    ]:
        stamp = row.get(day_key, "")[:10]
        if not stamp:
            continue

        def usable(r, field=field):
            return r.get(field) is not None and (
                field != "pe" or (r.get("traded") and r[field] > 0)
            )

        values = [r[field] for r in peers if r.get(day_key, "")[:10] == stamp and usable(r)]
        text = f"{row['name']} · {industry}，同币种、同{'日' if field == 'pe' else '报告期'}，排除自身。"
        if not usable(row) or len(values) < 3:
            text += f"{label}缺失、口径不适用或有效同行不足 3 只，跳过比较。"
        else:
            m = median(values)
            text += (
                f"{label} {fmt(row[field], suffix)}，{len(values)} 只同行中位数 {fmt(m, suffix)}。"
            )
        out.append(
            fact(
                text,
                "本机全市场统计 · " + ("腾讯证券" if field == "pe" else "东方财富"),
                day=stamp,
                symbol=row["symbol"],
                url=exchange.SOURCES["行情快照" if field == "pe" else "股票财务与行业"],
            )
        )
    return out


def sections(facts, question, selected):
    order = list(LABELS)
    if re.search("同行|中位数|估值|市盈率|PE", question, re.I):
        order.insert(0, order.pop(2))
    elif re.search("营收|盈利|业绩|利润|净利|财报|现金流|ROE", question, re.I):
        order.insert(0, order.pop(1))
    result = []
    for k in order:
        rows = [r for r in facts if r["tool"] == k]
        if rows:
            result.append(
                dict(
                    kind=k,
                    label=LABELS[k],
                    refs=[r["id"] for r in rows],
                    text="\n".join(r["day"] + " · " + r["text"] for r in rows),
                )
            )
    return result + [s for s in selected if s["kind"] == "next"]
