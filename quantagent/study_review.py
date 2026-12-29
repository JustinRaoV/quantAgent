"""Re-run the exact on-screen strategy with pinned quotes for an evidence-based offline review."""

from __future__ import annotations

import re

from .backtest import simulate
from .db import Problem
from .history import History
from .research import fact, fmt, pct, yuan
from .studies import Allocation, Study


class Review:
    def __init__(self, folder, study: Study, fingerprints):
        self.config = study
        self.expected = fingerprints
        self.cache = History(folder)

    def replay(self):
        self.pinned = {s: self.cache.get(s) for s in self.config.symbols}
        if any(self.expected[s] != info["fingerprint"] for s, (_, info) in self.pinned.items()):
            raise Problem("本机行情与这次回测不一致，请回到策略工作台重新回测。")
        self.result = simulate(self.config, self.pinned)
        r = self.result
        a = r["stats"]
        self.day = r["end"].isoformat()
        text = f"「{self.config.name}」在 {r['start']} 至 {r['end']} 的 {r['sessions']} 个交易日里，模拟资金从 {yuan(self.config.capital)} 变为 {yuan(a['ending'])}，累计收益 {pct(a['return_pct'])}。"
        if b := r["benchmark"]:
            diff = a["return_pct"] - b["return_pct"]
            text += f"同期 {self.config.benchmark} 买入持有收益 {pct(b['return_pct'])}，策略相对基准{('高' if diff >= 0 else '低')} {abs(diff):.2f} 个百分点。"
        elif r["benchmark_issue"]:
            text += r["benchmark_issue"]
        risk = f"最大回撤 {pct(a['max_drawdown'])}。"
        if a["peak_day"]:
            risk += f"对应高点 {a['peak_day']} 和低点 {a['trough_day']}。"
        low = min(
            (m, yr["year"], i + 1)
            for yr in r["months"]
            for i, m in enumerate(yr["months"])
            if m is not None
        )
        risk += f"区间内表现最弱的月份为 {low[1]} 年 {low[2]} 月，收益 {pct(low[0])}，首尾月可能不完整。"
        return [self.line(text), self.line(risk, watch=True)]

    def line(self, text, watch=False):
        return fact(text, "本机 ETF 历史模拟", day=self.day, level="watch" if watch else "info")

    def passive(self):
        """Apply the same eligibility, trading days, allocation and costs to buy-and-hold."""
        if all(p.mode == "hold" for p in self.config.parts):
            return [self.line("该方案所有子策略均为买入持有。")]
        parts = []
        for p in self.config.parts:
            targets = p.targets
            if p.mode == "momentum":
                cents, remainder = divmod(10000, len(targets))
                targets = [
                    Allocation(symbol=t.symbol, weight=(cents + (i < remainder)) / 100)
                    for i, t in enumerate(targets)
                ]
            parts.append(p.model_copy(update={"mode": "hold", "targets": targets}))
        control = self.config.model_copy(update={"parts": parts})
        ref = simulate(control, self.pinned)["stats"]
        a = self.result["stats"]
        gap = a["return_pct"] - ref["return_pct"]
        costs = a["fees"] + a["slippage"] - ref["fees"] - ref["slippage"]
        label = (
            "动量策略按全部候选等权，其他策略沿用目标权重。"
            if any(p.mode == "momentum" for p in self.config.parts)
            else "各策略沿用目标权重。"
        )
        return [
            self.line(
                f"同标的买入持有对照，{label}相同资金和费用参数下，对照累计收益 {pct(ref['return_pct'])}，最大回撤 {pct(ref['max_drawdown'])}。当前方案扣费后收益相差 {gap:+.2f} 个百分点，交易成本相差 {costs:+,.2f} 元。"
            )
        ]

    def costs(self):
        s = self.config
        a = self.result["stats"]
        text = f"{a['trade_count']} 笔模拟成交的佣金合计 {yuan(a['fees'])}，滑点成本 {yuan(a['slippage'])}。"
        if s.slippage_bps <= 95:
            bumped = s.model_copy(update={"slippage_bps": s.slippage_bps + 5})
            b = simulate(bumped, self.pinned)["stats"]
            diff = b["return_pct"] - a["return_pct"]
            text += f"若每次买卖的滑点各增加 5 bp，按整手重新成交后，累计收益为 {pct(b['return_pct'])}，变化 {diff:+.2f} 个百分点。成交份额也可能改变。"
        else:
            text += "设定滑点已接近参数上限，未进行额外压力测试。"
        return [self.line(text)]

    def periods(self):
        curve = self.result["curve"]
        if len(curve) < 120:
            return [self.line("样本少于 120 个交易日，暂不分段，不能据此判断策略是否稳定。", True)]
        mid = len(curve) // 2
        tests = []
        for segment in [curve[:mid], curve[mid:]]:
            sub = self.config.model_copy(
                update={"start": segment[0]["day"], "end": segment[-1]["day"]}
            )
            run = simulate(sub, self.pinned)
            tests.append(
                f"{run['start']} 至 {run['end']} 累计 {pct(run['stats']['return_pct'])}，最大回撤 {pct(run['stats']['max_drawdown'])}"
            )
        return [
            self.line(
                "前后两段按相同本金独立建仓。"
                + "。".join(tests)
                + "。这是样本内分段检查，未检验未来表现。"
            )
        ]

    def allocation(self):
        r = self.result
        a = r["stats"]
        amount = a["cash"] + a["pending"]
        text = f"期末现金与应收分红合计 {yuan(amount)}，占 {pct(amount * 100 / a['ending'])}。"
        if r["holdings"]:
            top = r["holdings"][0]
            text += f"最大持仓为 {top['symbol']}，占 {pct(top['weight'])}。"
        rows = []
        opening = r["opening"]
        first = f"首次建仓后现金 {yuan(opening['cash'])}，其中计划留存 {yuan(opening['planned_cash'])}。"
        if opening["positions"]:
            largest = opening["positions"][0]
            first += f"建仓时与目标相差最大的是 {largest['symbol']}，目标占本金 {pct(largest['target_pct'])}，按 100 份一手成交 {largest['quantity']} 份，成交金额占本金 {pct(largest['filled_pct'])}。"
        rows.append(self.line(first))
        if len(r["parts"]) > 1:
            overlap = [x for x in r["holdings"] if len(x["parts"]) > 1]
            if overlap:
                text += f"其中有 {len(overlap)} 只 ETF 被多条策略同时持有，合计占组合 {pct(sum(x['weight'] for x in overlap))}。"
                rows.extend(
                    self.line(
                        f"{x['symbol']} 同时出现在 "
                        + "、".join(t["name"] for t in x["parts"])
                        + f"，合计占 {pct(x['weight'])}。"
                    )
                    for x in overlap[:4]
                )
            else:
                text += "期末没有跨策略重复的 ETF 代码。不同 ETF 仍可能持有相同底层证券。"
            rows.append(
                self.line(
                    "各子策略对组合收益的贡献为 "
                    + "、".join(
                        f"{p['name']} {fmt(p['contribution'])} 个百分点" for p in r["parts"]
                    )
                    + "。"
                )
            )
            pairs = [
                (v, r["parts"][i]["name"], r["parts"][j]["name"])
                for i, row in enumerate(r["correlations"])
                for j, v in enumerate(row)
                if j > i and v is not None
            ]
            if pairs:
                value, left, right = max(pairs)
                rows.append(
                    self.line(
                        f"日收益相关系数最高的一对为「{left}」与「{right}」，相关系数 {value:.2f}。相关性按区间内收盘到收盘的日收益计算，未来可能变化。"
                    )
                )
        small = sorted({s for p in r["parts"] for s in p["small"]})
        if small:
            text += "、".join(small) + " 曾因分配的预算不足一手而无法建仓。"
        return [self.line(text, bool(small)), *rows]

    def sources(self):
        return [
            fact(
                f"{s['name']}（{s['symbol']}）使用 {s['start']} 至 {s['end']} 的 {s['count']} 条日线，数据指纹 {s['fingerprint'][:12]}。",
                "新浪财经日线 · 天天基金权益" + (" · 成交交叉核对" if s["volume_checks"] else ""),
                day=self.day,
                fetched=s["fetched"],
                url=s["events_url"],
                symbol=s["symbol"],
            )
            for s in self.result["sources"]
        ]


def sections(facts, question):
    topics = [
        ("表现和回撤", "replay", "回撤|基准|收益|表现"),
        ("同标的持有对照", "passive", "持有|对照|再平衡|超额"),
        ("前后两段能否复现", "periods", "分段|区间|稳定"),
        ("成本变化的影响", "costs", "费用|成本|佣金|滑点"),
        ("现金和持仓重叠", "positions", "现金|重叠|贡献|集中|整手"),
    ]
    result = []
    for label, kind, _ in sorted(topics, key=lambda row: not re.search(row[2], question)):
        rows = [f for f in facts if f["tool"] == kind]
        result.append(
            {
                "kind": kind,
                "label": label,
                "text": "\n".join(r["text"] for r in rows),
                "refs": [r["id"] for r in rows],
            }
        )
    return result
