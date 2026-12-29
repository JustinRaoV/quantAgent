"""Small, typed-in-practice research tools. Output is evidence, not model prose."""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import timedelta
from decimal import ROUND_HALF_UP, localcontext
from decimal import Decimal as D

from .analytics import ratio, simulate
from .db import Problem, rows, today
from .ledger import price_history
from .market import supports
from .memory import note_date
from .types import CATEGORIES, Scenario

TOOLS = {
    "overview": "核对资产总额和持仓",
    "risk": "检查集中度、回撤与资金储备",
    "monthly": "核对调仓目标、触发条件与账户资金限制",
    "replay": "核对行情指纹并重放模拟成交",
    "positions": "检查组合重叠、整手限制与剩余现金",
    "passive": "按相同资金和成本模拟同标的买入持有",
    "periods": "前后两段独立建仓复测",
    "costs": "提高滑点后重新模拟交易",
    "feeds": "核对日线与权益来源",
    "allocation": "按资产类别汇总全部账面敞口",
    "performance": "拆分投入、盈亏与收益率",
    "income": "核对现金、分红利息及费用",
    "goal": "测算目标进度和资金缺口",
    "scenario": "测算假设冲击带来的损益",
    "review": "追溯投资理由、偏好和待复核事项",
    "market": "比较报价与区间价格变化",
    "stock_prices": "核对股票行情与回撤",
    "stock_earnings": "比较累计业绩与单季变化",
    "stock_peers": "计算同行估值和盈利中位数",
    "etf_quote": "核验公开行情和参考净值",
    "premium": "核对同日折溢价、历史分位和公告",
    "valuation": "核对跟踪标的和估值口径",
    "comparison": "比较费率、同日价差和收益风险",
    "distribution": "核对每份现金分红与除息日期",
    "financials": "核对上市公司累计业绩和同比变化",
    "announcements": "查找近期公告标题及原始链接",
    "profile": "比较基金类型、基准与费率",
    "holdings": "检查基金披露的重仓股",
    "overlap": "识别不同基金与直接持仓的重叠",
}
PUBLIC = ("financials", "announcements", "profile", "holdings")
NOTE_LABELS = {
    "preference": "已确认偏好",
    "decision": "决策记录",
    "evidence": "手动资料",
    "archive": "旧版意见，未认定为交易",
}


def fmt(x, suffix="", places=2):
    if x is None:
        return "暂无"
    # Use the same decimal rounding as the ledger and the browser at half ticks.
    with localcontext() as ctx:
        ctx.rounding = ROUND_HALF_UP
        return f"{D(str(x)):,.{places}f}{suffix}"


def yuan(x):
    return "暂无" if x is None else "¥" + fmt(x)


def pct(x):
    return fmt(x, "%")


def fact(text, source="本地账本", *, day=None, url=None, fetched=None, symbol=None, level="info"):
    return {
        "text": text,
        "source": source,
        "day": day or today().isoformat(),
        "url": url,
        "fetched": fetched,
        "symbol": symbol,
        "level": level,
    }


def memory_facts(notes):
    result = []
    for n in notes:
        prefix = (n["symbol"] + " · ") if n["symbol"] else ""
        month = n["context"].get("month")
        if month:
            prefix = month + " 调仓决定 · "
        text = prefix + n["content"][:320]
        if n["outcome"]:
            text += f"。复核记录：{n['outcome'][:180]}"
        elif n["review"]:
            text += f"（{n['review']} 复核）"
        ctx = n["context"]
        result.append(
            fact(
                text,
                NOTE_LABELS[n["kind"]] + f" #{n['id']}",
                day=note_date(n),
                url=ctx.get("url"),
                symbol=n["symbol"],
                level="watch" if n["due"] else "info",
            )
            | {"month": month}
        )
        if "price_change" in ctx:
            start, end = ctx["price_at_decision"], ctx["latest"]
            result.append(
                fact(
                    f"{prefix}{start['day']} 至 {end['day']} 价格变动 {pct(ctx['price_change'])}，"
                    "未含分红、费用、汇兑与个人交易。",
                    start["source"] + " / " + end["source"],
                    day=end["day"],
                    symbol=n["symbol"],
                )
            )
    return result


def available(assets):
    options = [
        "overview",
        "risk",
        "allocation",
        "performance",
        "income",
        "goal",
        "scenario",
        "review",
    ]
    if assets:
        options.append("market")
    for kind in PUBLIC:
        if any(supports(a, kind) for a in assets):
            options.append(kind)
    if "holdings" in options:
        options.append("overlap")
    return {k: TOOLS[k] for k in options}


def monthly_facts(c, strategy_id="main"):
    from .db import setting
    from .rebalance import calculate, month_key
    from .strategy import strategy

    cfg = strategy(c, strategy_id)
    if cfg.id == "main" and setting(c, "strategy") is None:
        return [
            fact("尚未创建月度计划。可以先记录资产，或在月度调仓中选择自己的配置。")
            | {"section": "scope"}
        ]
    plan = calculate(c, config=cfg)
    record = setting(c, month_key(cfg.id, plan["month"]))
    source = cfg.name
    state = (
        "本月已归档，下列为当前快照。"
        if record and record["closed"]
        else "自动生成已暂停，下列仅为当前测算。"
        if not cfg.enabled
        else "尚未到本月自动生成日，下列为提前测算。"
        if today().day < cfg.day_of_month
        else ""
    )
    weights = "、".join(f"{t.label} {t.weight.normalize():f}%" for t in cfg.targets)
    rule = {
        "rebalance": "目标再平衡",
        "band": (
            f"持仓偏离达到 {cfg.band_pct.normalize():f} 个百分点时逐项调整，空仓可建仓"
            if cfg.band_scope == "asset"
            else f"任一项偏离达到 {cfg.band_pct.normalize():f} 个百分点时整组再平衡"
        ),
        "buy_only": "只买入低配项",
    }[cfg.mode]
    result = [
        fact(
            f"「{cfg.name}」每月 {cfg.day_of_month} 日检查，{rule}。{weights}。"
            + state
            + plan["reason"]
            + "工作台未授权实盘交易。",
            source,
        )
        | {"section": "scope"}
    ]
    if plan["missing"]:
        result.append(
            fact(
                "计划规模 "
                + yuan(plan["budget"])
                + "，目标金额为 "
                + "、".join(b["label"] + yuan(b["target"]) for b in plan["buckets"])
                + "。缺少资料，无法确认实际配置。",
                source,
            )
        )
        result[1]["section"] = "budget"
        return result + [
            fact("。".join(plan["missing"]), source, level="watch") | {"section": "limit"}
        ]
    result.append(
        fact(
            f"「{cfg.name}」持仓与分配的可用资金合计 "
            + yuan(plan["total"])
            + "，其中可用现金 "
            + yuan(plan["cash"])
            + "。",
            source,
        )
    )
    result[1]["section"] = "budget"
    for item in plan["buckets"]:
        gap = item["gap"]
        delta = ("高于目标" if gap < 0 else "低于目标") + yuan(abs(gap)) if gap else "与目标一致"
        result.append(
            fact(
                f"{item['label']} · 市值 {yuan(item['value'])}，占比 {pct(item['weight'])}，目标 {yuan(item['target'])}，{delta}。",
                source,
            )
            | {
                "section": "allocation",
                "difference": item["label"] + delta + "（当前 " + pct(item["weight"]) + "）",
            }
        )
    for order in plan["orders"]:
        detail = next(
            instrument
            for bucket in plan["buckets"]
            for instrument in bucket["instruments"]
            if (instrument["account"], instrument["symbol"]) == (order["account"], order["symbol"])
        )
        quote = detail["quote"]
        basis = quote["source"]
        if order["unit"] == "克" and order["side"] == "buy":
            basis = basis.replace("赎回价", "买入价")
        result.append(
            fact(
                f"{order['name']} · {order['symbol']} 参考{'增加' if order['side'] == 'buy' else '减少'} {order['quantity']:,f} {order['unit']}，单价 {order['price']:f}，参考金额 {fmt(order['amount'])} {order['currency']}，估计费用 {fmt(order['fee'])}。"
                + ("依赖同账户卖出资金可用。" if order["depends_on_sales"] else ""),
                basis,
                day=order["day"],
                url=quote.get("url"),
                fetched=quote["fetched"],
                symbol=order["symbol"],
            )
            | {"section": "order"}
        )
    if plan["orders"]:
        result.append(
            fact(
                "仅供复核，未填费率按零估算。实际买卖价、费用和可交易数量以机构实时信息为准。",
                source,
            )
            | {"section": "scope"}
        )
    for f in plan["funds"]:
        fx_quote = f["fx_quote"]
        if fx_quote:
            result.append(
                fact(
                    f"{f['name']} 按 1 {f['currency']} 折合 {f['rate']:f} 元人民币计算。",
                    fx_quote["source"],
                    day=fx_quote["day"],
                    url=fx_quote.get("url"),
                    fetched=fx_quote["fetched"],
                    symbol=fx_quote["symbol"],
                )
                | {"section": "budget"}
            )
    result.extend(fact(x, source, level="watch") | {"section": "limit"} for x in plan["warnings"])
    if any(o["depends_on_sales"] for o in plan["orders"]):
        result.append(
            fact(
                "部分买入依赖同一账户的卖出资金到账，需以机构实际可用余额为准。",
                source,
                level="watch",
            )
            | {"section": "limit"}
        )
    return result


def monthly_sections(facts, *, brief=False):
    """A model must never decide which side of a target a position is on."""
    sections = []
    if brief:
        highlights = []
        for name in ("overview", "performance", "goal"):
            entry = next((f for f in facts if f["tool"] == name), None)
            if entry and all(f["text"] != entry["text"] for f in highlights):
                highlights.append(entry)
        if highlights:
            sections.append(
                {
                    "kind": "brief",
                    "label": "全账本概况",
                    "text": "\n".join(f["text"] for f in highlights),
                    "refs": [f["id"] for f in highlights],
                }
            )
    for key, title in [
        ("allocation", "目标偏差"),
        ("order", "参考清单"),
        ("limit", "待核对"),
        ("budget", "计算范围"),
        ("scope", "计划状态"),
    ]:
        selected = [f for f in facts if f["tool"] == "monthly" and f.get("section") == key]
        if not selected:
            continue
        lines = [f.get("difference", f["text"]) for f in selected]
        text = (
            "，".join(lines) + "。"
            if key == "allocation"
            else ("\n" if key == "order" else " ").join(lines)
        )
        sections.append(
            {"kind": key, "label": title, "text": text, "refs": [f["id"] for f in selected]}
        )
    risks = [f for f in facts if f["tool"] == "risk" and f.get("level") == "high"][:3]
    if risks:
        sections.append(
            {
                "kind": "risk",
                "label": "全账本风险",
                "text": "\n".join(f["text"] for f in risks),
                "refs": [f["id"] for f in risks],
            }
        )
    previous = next(
        (f for f in facts if f.get("month") and f["tool"] in ("memory", "review")), None
    )
    if previous:
        sections.append(
            {
                "kind": "previous",
                "label": "相关调仓决定",
                "text": previous["text"],
                "refs": [previous["id"]],
            }
        )
    return sections


def personal(tool, p, notes, request):
    out = []
    policy = p["policy"]
    if tool == "review":
        return memory_facts(notes) or [fact("没有相关的确认记忆或决策记录。", "投资记录")]
    if not p["count"] and tool != "goal":
        return [fact("尚未录入资产或流水，无法判断个人敞口、盈亏或风险。", level="watch")]
    if tool == "overview":
        if p["value"] is None:
            out.append(
                fact(
                    f"可估值部分 {yuan(p['priced'])}，因为存在缺价或缺汇率，资产总额暂不计算。",
                    level="high",
                )
            )
        else:
            out.append(
                fact(
                    f"组合总额 {yuan(p['value'])}，其中现金 {yuan(p['cash'])}，共 {len(p['positions'])} 笔持仓。"
                )
            )
        for pos in sorted(p["positions"], key=lambda x: x["symbol"] not in request.symbols)[:6]:
            quote = pos["quote"] or {}
            pnl = fmt(pos["unrealized"], " " + pos["currency"])
            out.append(
                fact(
                    f"{pos['name']}（{pos['symbol']}）在 {pos['account_name']} 的市值为 {yuan(pos['value'])}，"
                    f"占组合 {pct(pos['weight'])}，原币浮动盈亏 {pnl}。",
                    quote.get("source", "本地账本"),
                    day=quote.get("day"),
                    url=quote.get("url"),
                    fetched=quote.get("fetched"),
                    symbol=pos["symbol"],
                )
            )
        if p["gaps"]:
            out.append(
                fact(
                    "报价需核验的标的或汇率包括 " + "、".join(p["gaps"]) + "。",
                    "估值检查",
                    level="watch",
                )
            )
    elif tool == "risk":
        out.extend(
            fact(i["title"] + "。" + i["body"], "账本与风险约束", level=i["level"])
            for i in p["risks"][:12]
        )
        if p["largest"]:
            out.append(
                fact(
                    f"按跨账户合并计算，最大单项 {p['largest']} 占 {pct(p['largest_weight'])}。未穿透基金底层资产。",
                    symbol=p["largest"],
                )
            )
        if p["drawdown"] is not None:
            out.append(
                fact(
                    f"时间加权净值当前回撤 {pct(p['drawdown'])}，记录期最大回撤 {pct(p['max_drawdown'])}。",
                    "净值序列",
                )
            )
        missing = [
            label
            for k, label in (("cap", "单项上限"), ("reserve", "现金储备"), ("drawdown", "回撤阈值"))
            if policy[k] is None
        ]
        if missing:
            out.append(
                fact(
                    "以下限制尚未设置，无法判断是否符合个人计划：" + "、".join(missing) + "。",
                    "投资计划",
                )
            )
        elif not p["risks"]:
            out.append(
                fact("当前没有触发已配置的检查条件。未覆盖流动性、信用或全部底层风险。", "风险约束")
            )
    elif tool == "allocation":
        for row in p["allocation"]:
            if row["weight"] is None:
                continue
            text = f"{row['label']}为 {yuan(row['value'])}，占 {pct(row['weight'])}"
            if row["target"] is not None:
                text += f"，目标 {pct(row['target'])}，偏离 {row['delta']:+.2f} 个百分点，按当前总额计算的目标减实际为 {yuan(row['gap'])}"
            out.append(fact(text + "。", "账本与投资计划"))
        if not policy["targets"]:
            out.append(
                fact(
                    "这里按整个账本的资产大类汇总。月度等权计划仅覆盖绑定的标的及纳入的现金。",
                    "统计口径",
                )
            )
        if p["value"] is None:
            out.append(fact("总额未核实，暂停计算配置偏离。", "估值检查", level="watch"))
    elif tool == "performance":
        out.append(
            fact(
                f"自 {p['start']} 起净投入 {yuan(p['net'])}，累计盈亏 {yuan(p['pnl'])}，"
                f"时间加权收益 {pct(p['twr'])}，年化资金加权收益 {pct(p['irr'])}。",
                "现金流与净值序列",
            )
        )
        if p["estimated"]:
            out.append(
                fact(
                    "序列有沿用成交、期初或过期价格的时点，收益与回撤只能作为估计。",
                    "估值检查",
                    level="watch",
                )
            )
        if p["flow_gaps"] or p["twr"] is None:
            out.append(
                fact("部分历史数据不足，未用零填补缺失的收益率。", "估值检查", level="watch")
            )
        start = (today() - timedelta(days=30)).isoformat()
        older = next((v for v in reversed(p["series"]) if v["day"] <= start), None)
        if older and older["twr"] is not None and p["twr"] is not None and older["twr"] > -100:
            change = ratio(p["twr"] - older["twr"], 100 + older["twr"])
            out.append(
                fact(f"相对 {older['day']} 的组合时间加权回报为 {pct(change)}。", "净值序列")
            )
    elif tool == "income":
        for a in p["accounts"]:
            out.append(
                fact(
                    f"{a['name']} · 现金 {fmt(a['cash'])}，累计分红与利息净额 {fmt(a['income'])}，"
                    f"另列及交易内费用合计 {fmt(a['fees'])}，以上均按 {a['currency']} 计。"
                )
            )
        if policy["reserve"] is not None and p["cash"] is not None:
            out.append(
                fact(
                    f"现金减储备目标为 {yuan(p['cash'] - policy['reserve'])}。未考虑取用限制。",
                    "投资计划",
                )
            )
    elif tool == "goal":
        if policy["goal"] and p["count"] and p["value"] is not None:
            gap = max(D(0), policy["goal"] - p["value"])
            target = policy["deadline"]
            text = f"{policy['label'] or '资产目标'}已完成 {pct(p['goal_pct'])}，按全部资产计算还差 {yuan(gap)}。"
            if target and target > today() and gap:
                months = (
                    (target.year - today().year) * 12
                    + target.month
                    - today().month
                    + (target.day > today().day)
                )
                text += f"假设收益与中途支出均为零，在 {target} 前分 {months} 期等额补足，每期约 {yuan(gap / months)}。"
            out.append(fact(text, "账本与投资计划"))
        else:
            out.append(fact("缺少目标金额或完整估值，暂不能测算目标进度。", "投资计划"))
    elif tool == "scenario":
        scenario = request.scenario or Scenario(shocks={"stock": -10, "etf": -10, "fund": -10})
        try:
            result = simulate(p, scenario)
        except Problem as exc:
            return [fact(str(exc), "假设测算", level="watch")]
        shocks = "、".join(CATEGORIES[k] + f" {v:+f}%" for k, v in scenario.shocks.items() if v)
        if scenario.fx:
            shocks += f"；外币兑人民币 {scenario.fx:+f}%"
        out.append(
            fact(
                f"假设{shocks or '资产价格不变'}，其余价格不变，损益变化 {yuan(result['change'])}（{pct(result['change_pct'])}）。"
                f"再计入新增现金 {yuan(scenario.contribution)}，总额约 {yuan(result['value'])}。此为指定情景，未估计发生概率。",
                "静态情景测算" if request.scenario else "默认压力情景",
            )
        )
    return out


def prices(c, assets):
    history = defaultdict(dict)
    for q in price_history(c, today(), {a["symbol"] for a in assets}):
        history[q["symbol"]][q["day"]] = q
    out = []
    for a in assets:
        s = a["symbol"]
        observations = list(history[s].values())
        if not observations:
            out.append(
                fact(f"{s} 未取得独立报价，无法计算区间变化。", "报价检查", symbol=s, level="watch")
            )
            continue
        last = observations[-1]
        change = ""
        if len(observations) >= 2:
            first = observations[-min(21, len(observations))]
            change = f"从 {first['day']} 的 {first['price']} 至该日变动 {pct(ratio(D(last['price']) - D(first['price']), D(first['price'])))}，未计分红及份额调整。"
        stale = last["day"] < (today() - timedelta(days=5)).isoformat()
        warning = "已超过 5 个自然日，需更新。" if stale else ""
        out.append(
            fact(
                f"{a['name']}（{s}）最近记录为 {last['price']} {a['currency']}。{warning}{change}",
                last["source"],
                day=last["day"],
                url=last["url"],
                fetched=last["fetched"],
                symbol=s,
                level="watch" if stale else "info",
            )
        )
    return out


def documents(c, kind, s):
    records = rows(
        c,
        """SELECT * FROM documents WHERE symbol=? AND kind=? AND day<=?
                       ORDER BY day DESC,id DESC LIMIT 24""",
        (s, kind, today().isoformat()),
    )
    seen = set()
    for doc in records:
        values = json.loads(doc["content"])
        key = values.get("period", doc["url"])
        if key in seen:
            continue
        seen.add(key)
        yield doc | {"content": values}


def document_facts(c, kind, assets):
    output = []
    for a in assets:
        if not supports(a, kind):
            continue
        s = a["symbol"]
        docs = list(documents(c, kind, s))
        for d in docs[: {"financials": 2, "announcements": 4, "profile": 1, "holdings": 1}[kind]]:
            info = d["content"]
            text = d["title"] + "。"
            if kind == "financials":

                def billions(key, info=info):
                    return (
                        fmt(D(info[key]) / 100000000, " 亿元")
                        if info[key] is not None
                        else "未披露"
                    )

                text += f"营业总收入 {billions('TOTAL_OPERATE_INCOME')}，同比 {pct(info['YSTZ'])}，归母净利润 {billions('PARENT_NETPROFIT')}，同比 {pct(info['SJLTZ'])}。每股经营现金流 {fmt(info['MGJYXJJE'], ' 元')}。"
            elif kind == "announcements":
                text += "仅核对标题，请查阅公告原文。"
            elif kind == "profile":
                text += (
                    "，".join(
                        k + " " + info[k]
                        for k in (
                            "基金类型",
                            "基金经理人",
                            "业绩比较基准",
                            "管理费率",
                            "托管费率",
                            "销售服务费率",
                        )
                        if k in info
                    )
                    + "。"
                )
            else:
                holdings = info["stocks"]
                text += (
                    f"披露的 {len(holdings)} 只合计占当期净值 {pct(sum(D(r['weight']) for r in holdings))}，其中"
                    + "、".join(f"{r['name']} {pct(r['weight'])}" for r in holdings[:5])
                    + "。持仓可能已经改变。"
                )
            output.append(
                fact(
                    s + " · " + text,
                    d["source"],
                    day=d["day"],
                    url=d["url"],
                    fetched=d["fetched"],
                    symbol=s,
                )
            )
    return output


def overlap(c, assets, snapshot):
    weights = defaultdict(D)
    for p in snapshot["positions"]:
        if p["weight"] is not None:
            weights[p["symbol"]] += p["weight"]
    matches = defaultdict(list)
    held = {p["symbol"] for p in snapshot["positions"]}
    names = {}
    for s in weights:
        if s.endswith((".SH", ".SZ", ".HK")) and any(
            p["symbol"] == s and p["category"] == "stock" for p in snapshot["positions"]
        ):
            matches[s.split(".")[0]].append((s, weights[s], "直接持有"))
    references = []
    for a in assets:
        s = a["symbol"]
        doc = next(documents(c, "holdings", s), None)
        if not doc:
            continue
        references.append(
            fact(
                s + " 的穿透依据为该期已披露股票持仓。",
                doc["source"],
                day=doc["day"],
                url=doc["url"],
                fetched=doc["fetched"],
                symbol=s,
            )
        )
        for pos in doc["content"]["stocks"]:
            code = pos["code"]
            names[code] = pos["name"]
            share = weights[s] * D(pos["weight"]) / 100 if weights[s] else D(0)
            matches[code].append(
                (
                    s,
                    share,
                    doc["day"]
                    + " · "
                    + pct(pos["weight"])
                    + (" · 实际持有" if s in held else " · 仅研究"),
                )
            )
    output = []
    for code, parts in matches.items():
        if len(parts) < 2:
            continue
        total = sum(c[1] for c in parts)
        text = (
            names.get(code, code)
            + " 出现在 "
            + "、".join(f"{s}（{desc}）" for s, _, desc in parts)
            + "。"
        )
        if any(s not in held for s, _, _ in parts):
            text += "仅研究的产品未计入当前组合。该重叠不代表已发生重复投资。"
        if total:
            text += f"按当前组合权重与上述披露估算，已识别部分约占组合 {pct(total)}。"
        output.append((total, fact(text, "持仓交叉核对")))
    result = [v for _, v in sorted(output, key=lambda i: -i[0])[:6]]
    if not result:
        result = [fact("当前资料不足或披露样本未见重叠，不能据此断言组合已分散。", "持仓交叉核对")]
    return result + references
