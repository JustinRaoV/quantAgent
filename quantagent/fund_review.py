"""Grounded ETF comparison and snapshot checks. No ledger reads or trading capabilities."""

from __future__ import annotations

import re
from datetime import timedelta
from decimal import Decimal as D

from .db import TZ, Problem
from .funds import DIVIDEND_NOTICE, TRADING_NOTICE
from .research import fact, fmt

DISTRIBUTIONS = re.compile("分红|派息|股息|除息|红利低波|收益分配")
HOLDINGS = re.compile("重仓|持仓|集中度|持股|成分股|重合|重叠|底层|穿透|交集")
NOTICES = re.compile("公告|风险提示|停牌|复牌|停复牌|申购|赎回|申赎|清算|终止上市")


def signed(value):
    return ("+" if value > 0 else "") + fmt(value, "%")


def check_premium(q, trigger, limit, clock):
    at = q["at"]
    if not at or not q["iopv"]:
        raise Problem("缺少可核对的同一快照参考净值，未判断折溢价条件。")
    local = at.astimezone(TZ)
    if local.date() != clock.astimezone(TZ).date() or at > clock + timedelta(minutes=2):
        raise Problem("未取得当天快照，节假日和旧行情不判断触发条件。")
    if local.hour < 15 and clock - at > timedelta(minutes=30):
        raise Problem("盘中行情超过 30 分钟，未判断触发条件。")
    rate = (q["price"] / q["iopv"] - 1) * 100
    above = trigger == "above"
    crossed = rate >= limit if above else rate <= limit
    condition = ("≥" if above else "≤") + f"{limit:.2f}%"
    return crossed, f"{q['name']} {local:%Y-%m-%d %H:%M} 参考折溢价 {rate:+.4f}%，" + (
        "已达到" if crossed else "未达到"
    ) + f"条件 {condition}。"


def from_row(detail, text, source, day, url, fetched, watch=False):
    return fact(
        text,
        source,
        day=str(day),
        url=url,
        fetched=fetched,
        symbol=detail["item"]["symbol"],
        level="watch" if watch else "info",
    )


def quotes(details):
    result = []
    for d in details:
        q = d["item"]
        at = q["at"]
        when = at.astimezone(TZ).strftime("%H:%M") if at else "收盘"
        text = f"{q['name']}（{q['symbol']}）{when} 市价 {q['price']:.3f} 元"
        if q["iopv"]:
            text += f"，同一快照参考净值 {q['iopv']:.4f}，参考折溢价 {signed(q['indicative'])}"
        if q["amount"] is not None:
            text += f"，成交额 {fmt(q['amount'] / D(100000000))} 亿元"
        result.append(
            from_row(
                d,
                text + "。",
                "腾讯行情" if at else "新浪财经",
                q["day"],
                d["sources"]["quote"] if at else d["meta"]["quotes_url"],
                q["fetched"]["price"],
            )
        )
    return result


def notice_fact(d, notice):
    q = d["item"]
    return from_row(
        d,
        q["name"] + " · " + notice["title"] + "（标题，实施时间以原文为准）",
        "东方财富基金公告",
        notice["day"],
        f"https://data.eastmoney.com/notices/detail/{q['symbol'][:6]}/{notice['code']}.html",
        q["fetched"]["notices"],
        True,
    )


def notices(details, question):
    """Review the local bulletin index, without inferring current trading status from a headline."""
    result = []
    for d in details:
        q = d["item"]
        if not q["fetched"]["notices"]:
            continue
        topics = {q["alert"]["topic"]} if q["alert"] else set()

        def relevant(n):
            requested = bool(
                (DISTRIBUTIONS.search(question) and DIVIDEND_NOTICE.search(n["title"]))
                or (TRADING_NOTICE.search(question) and TRADING_NOTICE.search(n["title"]))
            )
            return requested, bool(n["topic"]), n["day"]

        # Use at most one headline per subject, including the primary alert in premiums().
        for n in sorted(d["notices"], key=relevant, reverse=True):
            if n["topic"] in topics or (topics and not n["topic"]):
                continue
            result.append(notice_fact(d, n))
            topics.add(n["topic"])
            if len(topics) >= 3:
                break
    return result


def premiums(details):
    result = []
    for d in details:
        q = d["item"]
        p = q["premium"]
        if p:
            text = f"{q['name']}同日收盘价 {p['close']:.3f} 元，单位净值 {p['nav']:.4f}，折溢价 {signed(p['pct'])}。"
            if p["rank"] is not None:
                text += f"近 {p['count']} 个配对日中位数 {signed(p['median'])}，当前处于 {fmt(p['rank'], '%', 1)} 分位。"
            if q["day"] != p["day"]:
                text += "配对日与行情日不同。"
            result.append(
                from_row(
                    d,
                    text,
                    "新浪财经日线与天天基金净值",
                    p["day"],
                    d["sources"]["nav"],
                    q["fetched"]["nav"],
                )
            )
        if notice := q["alert"]:
            result.append(notice_fact(d, notice))
    return result


def valuation(details):
    result = []
    seen = set()
    for d in details:
        q = d["item"]
        p = q["profile"]
        if p:
            text = q["name"] + "跟踪" + (p["tracker"] or "标的未披露")
            if p["fee"] is not None and p["custody"] is not None:
                text += f"，年管理费 {p['fee']:.2f}%，托管费 {p['custody']:.2f}%"
            if p["size"] is not None:
                text += f"，{p['size_day'] or '披露'} 规模 {fmt(p['size'])} 亿元"
            result.append(
                from_row(
                    d,
                    text + "。",
                    "天天基金 · 基金资料查阅日",
                    p["fetched"].astimezone(TZ).date(),
                    d["sources"]["profile"],
                    p["fetched"],
                )
            )
        if not (v := q["ref"]) or v["key"] in seen:
            continue
        seen.add(v["key"])
        if v["gold"] is not None:
            source = "上海黄金交易所"
            text = f"Au99.99 收盘 {v['gold']:.2f} 元/克，与基金每份净值单位不同。"
        elif v["five"] is not None:
            source = "中债国债收益率曲线"
            text = f"人民币国债收益率，5 年 {v['five']:.4f}%，10 年 {v['ten']:.4f}%。该曲线不代表美债或 ETF 的实际回报。"
        else:
            source = "雪球基金 · 指数估值"
            text = f"{p['tracker']} PE (TTM) {fmt(v['pe'])}，PB (MRQ) {fmt(v['pb'])}，股息率 {fmt(v['dividend'], '%')}。PE 历史分位 {fmt(v['pe_rank'], '%')}，统计区间最长近十年。"
        result.append(from_row(d, text, source, v["day"], d["sources"]["ref"], v["fetched"]))
    return result


def distributions(details):
    result = []
    for detail in details:
        q = detail["item"]
        d = q["distribution"]
        text = f"{q['name']} · {d['start']} 至 {d['end']}，"
        if not d["complete"]:
            text += "日线历史不足一年，暂不计算分红率。"
        elif d["converted"]:
            text += "期间有份额折算，暂不合计每份分红。"
        else:
            text += f"按除息日统计 {d['count']} 次，每份现金 {fmt(d['cash'], places=4)} 元，除以期末收盘价 {fmt(d['close'], places=3)} 元，近 12 个月基金分红率 {fmt(d['ratio'], '%')}。"
        if upcoming := d["pending"]:
            text += f"{upcoming['ex']} 的除息晚于日线末日，未计入。"
        result.append(
            from_row(
                detail,
                text,
                "天天基金 · 基金分红与折算",
                d["end"],
                detail["meta"]["events_url"],
                q["fetched"]["history"],
            )
        )
    return result


def holdings(data):
    result = []
    for g in data["groups"]:
        for j, fund in enumerate(g["funds"]):
            top = sorted(
                (r for r in g["rows"] if r["weights"][j] is not None),
                key=lambda r: r["weights"][j],
                reverse=True,
            )[:3]
            example = "、".join(
                f"{r['name']}（{r['code']}）{fmt(r['weights'][j], '%')}" for r in top
            )
            text = f"{fund['name']} 报告期前 {fund['count']} 只重仓证券合计占当期净值 {fmt(fund['total'], '%')}，其中有 {example}。"
            result.append(
                fact(
                    text,
                    "天天基金 · 定期持仓节选",
                    day=str(g["day"]),
                    url=fund["url"],
                    symbol=fund["symbol"],
                    fetched=fund["fetched"],
                )
            )
        if g["weight"] is not None:
            text = f"同一报告期的 {len(g['funds'])} 只基金，披露节选中共有 {g['shared']} 只同代码且同名的证券。逐只取各基金的最低权重，合计 {fmt(g['weight'], '%')}。仅比较本期披露节选，完整重叠情况及当前仓位未知。"
            result.append(fact(text, "本机比较 · 重仓交集", day=str(g["day"])))
    return result


def comparison(details):
    result = []
    for d in details:
        q = d["item"]
        text = f"{q['name']}近 20 个交易日总收益 {fmt(q['r20'], '%')}，近 250 个交易日总收益 {fmt(q['r250'], '%')}，同期最大回撤 {fmt(q['drawdown'], '%')}，年化波动率 {fmt(q['volatility'], '%')}。"
        result.append(
            from_row(
                d,
                text,
                "本地日线 · 分红再投资与份额折算",
                q["end"],
                d["meta"]["quotes_url"],
                q["fetched"]["history"],
            )
        )
    all_items = [d["item"] for d in details]
    fees = []
    for q in all_items:
        p = q["profile"]
        if p and p["fee"] is not None and p["custody"] is not None:
            fees.append((p["fee"] + p["custody"], q["name"], p["fetched"].astimezone(TZ).date()))
    if len(fees) == len(all_items) > 1 and len({f[2] for f in fees}) == 1:
        fees.sort()
        lo, hi = fees[0], fees[-1]
        text = f"年管理费与托管费合计，{lo[1]} {lo[0]:.2f}%，{hi[1]} {hi[0]:.2f}%，每万元静态市值年费相差 {(hi[0] - lo[0]) * 100:.2f} 元。费用已在净值中计提。"
        if hi[0] == lo[0]:
            text = f"所选 {len(fees)} 只 ETF 的年管理费与托管费合计均为 {lo[0]:.2f}%。费用已在净值中计提。"
        result.insert(0, fact(text, "本机比较 · 基金费率", day=str(lo[2])))
    pairs = [q for q in all_items if q["premium"]]
    if len(pairs) == len(details) > 1:
        days = {q["premium"]["day"] for q in pairs}
        indices = {q["index"] or (q["profile"] or {}).get("tracker") for q in pairs}
        if len(days) == len(indices) == 1 and all(indices):
            pairs.sort(key=lambda q: q["premium"]["pct"])
            low, high = pairs[0], pairs[-1]
            spread = high["premium"]["pct"] - low["premium"]["pct"]
            text = f"同标的、同日配对的 {len(pairs)} 只 ETF 中，{low['name']}为 {signed(low['premium']['pct'])}，{high['name']}为 {signed(high['premium']['pct'])}，相差 {fmt(spread)} 个百分点。"
            result.insert(0, fact(text, "本机比较 · 同日折溢价", day=str(low["premium"]["day"])))
    return result


def sections(facts, question, selected=()):
    """Complete requested topics across the whole basket. A model may flag additional evidence."""
    result = []
    shown = set()
    by_id = {f["id"]: f for f in facts}
    groups = {}
    for f in facts:
        key = f["tool"]
        if key == "valuation" and "基金资料" in f["source"]:
            key = "fees"
        if key == "comparison" and not f["symbol"]:
            key = "differences"
        if f["level"] == "watch":
            key = "notice"
        groups.setdefault(key, []).append(f)

    def add(key, label, rows):
        items = [r for r in rows if r["id"] not in shown]
        if not items:
            return
        refs = [r["id"] for r in items]
        shown.update(refs)
        result.append(
            {
                "kind": key,
                "label": label,
                "text": "\n".join(f["day"] + " · " + f["text"] for f in items),
                "refs": refs,
            }
        )

    def matches(pattern):
        return bool(re.search(pattern, question, re.I))

    quote = matches("快照|行情|现价|参考净值|成交额|IOPV")
    premium = matches("折价|溢价|净值|价差")
    cost = matches("费用|费率|成本|管理费|托管费")
    value = matches("估值|收益率曲线|股息|市盈|市净|PE|PB|金价|利率")
    risk = matches("收益(?!分配)|回撤|波动|表现|风险(?!提示|公告)") and "收益率曲线" not in question
    aggregate = groups.get("differences", [])
    paired = any("同日" in r["source"] for r in aggregate)
    other_topic = (
        risk
        or value
        or premium
        or HOLDINGS.search(question)
        or DISTRIBUTIONS.search(question)
        or NOTICES.search(question)
    )
    if aggregate and (cost or (premium and paired) or (matches("比较|差异") and not other_topic)):
        add("differences", "同标的差异" if paired else "费用比较", aggregate)
    if HOLDINGS.search(question):
        add("holdings", "基金披露的股票重仓", groups.get("holdings", []))
    if DISTRIBUTIONS.search(question):
        add("distribution", "基金现金分红", groups.get("distribution", []))
    if risk:
        add("comparison", "区间收益与风险", groups.get("comparison", []))
    if quote or (premium and len(groups.get("etf_quote", [])) == 1):
        add("etf_quote", "行情快照", groups.get("etf_quote", []))
    if premium and (not paired or "价差" not in question):
        add("premium", "同日折溢价", groups.get("premium", []))
    if matches("规模|管理人|跟踪|具体费率") or (cost and not aggregate):
        add("fees", "基金资料与费率", groups.get("fees", []))
    if value or (paired and cost and not risk):
        add("valuation", "标的估值与参考", groups.get("valuation", []))
    if NOTICES.search(question):
        add("notice", "近期公告", groups.get("notice", []))
    if not result and not selected:
        for key, label in [
            ("premium", "同日折溢价"),
            ("valuation", "标的估值与参考"),
            ("etf_quote", "行情快照"),
        ]:
            add(key, label, groups.get(key, []))
            if len(result) >= 2:
                break
    if not result:
        result.extend(selected)
        shown.update(k for part in selected for k in part["refs"])
        add("notice", "近期公告", groups.get("notice", []))
        return result
    # The constrained model only chooses evidence IDs. Preserve its countercheck and next
    # question without repeating rows already shown or hiding a requested fund.
    for part in selected:
        if part["kind"] == "counter":
            add("counter", "还需核对", [by_id[k] for k in part["refs"]])
        if part["kind"] == "next":
            result.append(part)
    if groups.get("notice"):
        add("notice", "近期公告", groups["notice"])
    return result
