"""Offline, pinned research tools for a factor or fixed-allocation portfolio."""

from collections import Counter
from decimal import Decimal as D

from ..db import Problem
from ..research import fact, pct, yuan
from .diagnostics import diagnose
from .fundamentals import CATALOG, FINANCIAL
from .portfolio import compose
from .service import pinned
from .simulation import simulate
from .spec import Basket
from .verification import partition


class MixedReview:
    def __init__(self, folder, study, expected):
        self.folder = folder
        self.spec = study
        self.expected = expected
        self.combined = isinstance(study, Basket)
        self.run = compose if self.combined else simulate

    def line(self, text, watch=False):
        return fact(
            text,
            "本机股基模拟 · " + self.expected[:10],
            day=self.day,
            level="watch" if watch else "info",
        )

    def replay(self):
        self.market = pinned(self.folder, self.expected)
        self.result = r = self.run(self.spec, self.market)
        self.day = r["end"].isoformat()
        stats = r["stats"]
        text = f"「{self.spec.name}」在 {r['start']} 至 {r['end']} 的 {r['sessions']} 个交易日里，由 {yuan(self.spec.capital)} 变为 {yuan(stats['ending'])}，累计 {pct(stats['return_pct'])}。最大回撤 {pct(stats['max_drawdown'])}。"
        if ref := r["benchmark"]:
            text += f"同期 {self.spec.benchmark} 不计费用的总回报为 {pct(ref['return_pct'])}。"
        checks = [self.line(text)]
        if self.combined:
            checks.append(
                self.line(
                    "按初始比例分配资金，逐日合并净值。各策略独立核算现金和费用，不在策略间调款或抵消委托。固定标的仍可能存在事后选择偏差。",
                    True,
                )
            )
            checks.extend(
                self.line(
                    f"「{s.key}」分配 {yuan(r['members'][k]['stats']['initial'])}，对组合累计收益贡献 {r['members'][k]['contribution']:+.2f} 个百分点。"
                )
                for k, s in enumerate(self.spec.sleeves)
            )
            return checks
        if self.spec.selector:
            snapshots = [c["screen"] for c in r["cycles"]]
            if self.spec.selector.financial:
                omitted = sum(
                    s["excluded"].get(k, 0)
                    for s in snapshots
                    for k in ("unpublished", "stale", "incomplete")
                )
                base = sum(s["base"] for s in snapshots)
                checks.append(
                    self.line(
                        f"财报取信号日前已披露的版本，报告期距信号日不超过 {self.spec.selector.max_report_days} 天。"
                        f"共 {base:,} 个候选样本中，{omitted:,} 个因披露、股本或财务口径不足未参与评分。样本按股票和调仓日计，缺失可能造成选择偏差。",
                        bool(omitted),
                    )
                )
                fields = [k for k in self.spec.selector.fields if k in FINANCIAL]
                if base:
                    valid = {k: sum(s["coverage"][k] for s in snapshots) for k in fields}
                    weakest = min(valid, key=valid.get)
                    checks.append(
                        self.line(
                            f"所用基本面因子中，「{CATALOG[weakest][0]}」在基础股票池的有效覆盖率最低，为 "
                            f"{valid[weakest] / base:.1%}。覆盖率按每个股票与信号日计算，未按后续收益筛选。",
                            valid[weakest] < base * 0.7,
                        )
                    )
            if self.spec.selector.bounds:
                failed = Counter()
                for s in snapshots:
                    for b in s["constraints"]:
                        failed[b["field"]] += b["failed"]
                if failed:
                    k, n = failed.most_common(1)[0]
                    checks.append(
                        self.line(
                            f"按设置顺序逐项筛选，「{CATALOG[k][0]}」首先排除 {n:,} 个候选样本。"
                            "分位门槛按当日基础池中该因子的有效值计算，不随条件顺序改变。"
                        )
                    )
            thin = sum(x["selected"] < x["slots"] for x in snapshots)
            checks.append(
                self.line(
                    f"按上一交易日收盘时的上市区间和行情选股。{len(snapshots)} 次筛选中，参与排名的股票为 {min(s['eligible'] for s in snapshots)} 至 {max(s['eligible'] for s in snapshots)} 只，{thin} 次未选满。",
                    bool(thin),
                )
            )
        if self.spec.fixed:
            checks.append(
                self.line(
                    "固定标的由研究者手选，可能有事后挑选及幸存偏差。历史股票池不能消除这部分偏差。",
                    True,
                )
            )
        return checks

    def allocation(self):
        stats = self.result["stats"]
        counts = (
            Counter(self.result["skipped"])
            if self.combined
            else Counter(r["reason"] for r in self.result["orders"] if r["reason"])
        )
        text = f"共 {stats['reviews']} 次检查、{stats['trade_count']} 笔模拟成交。期末现金 {yuan(stats['cash'])}，另有待付分红 {yuan(stats['pending'])}。"
        if counts:
            text += (
                f"{stats['blocked']} 项调整未执行，其中"
                + "、".join(f"{k} {v} 次" for k, v in counts.most_common(3))
                + "。"
            )
        high = max(self.result["positions"], key=lambda p: p["weight"], default=None)
        if high and high["shares"]:
            text += f"最大一笔期末持仓为 {high['symbol']}，占 {pct(high['weight'])}。"
        lines = [self.line(text, bool(counts))]
        if peak := stats["peak_participation"]:
            lines.append(
                self.line(
                    f"事后按同日、同证券、同方向汇总。成交占全天成交量的峰值是 {peak['day']} 的 {peak['symbol']}，为 {peak['pct']:.3f}%。无法用全天成交量证明开盘有足够深度。"
                )
            )
        if self.combined:
            shared = sum(len(p["members"]) > 1 for p in self.result["positions"])
            conflicts = len(self.result["conflicts"])
            lines.append(
                self.line(
                    f"期末有 {shared} 只证券由多个子策略共同持有。区间内出现 {conflicts} 个同证券同日反向成交的情形，均按各笔独立计费。",
                    bool(shared or conflicts),
                )
            )
        elif self.spec.selector and len(self.result["cycles"]) > 1:
            diagnostic = diagnose(self.spec, self.market)
            test = diagnostic["summary"]["composite"]
            size = len(diagnostic["periods"])
            msg = f"事后检验 {size} 期，综合分与下一期毛收益的秩相关可计算 {test['valid']} 期。"
            if test["ic"] is not None:
                msg += f"平均 Rank IC 为 {test['ic']:+.3f}。"
            if test["spread"] is not None:
                msg += f"在两端分组都有样本的 {test['pairs']} 期，高分减低分的平均收益差为 {test['spread']:+.2f} 个百分点。"
            lines.append(
                self.line(
                    msg + "假设每期重新建仓，无法买入记为现金，未扣成本。结果不用于选股。",
                    test["valid"] < size,
                )
            )
            universe = diagnostic["universe"]
            lines.append(
                self.line(
                    f"各检验期合计有 {universe['ranked']} 只股票参与排名。其中 {len(universe['departed'])} 只随后在回测区间内终止上市，含被吸收合并。终止上市日期仅供事后核对。"
                )
            )
        if (
            stats["stale_days"]
            or stats["delistings"]
            or stats["exchanges"]
            or stats["liquidations"]
        ):
            lines.append(
                self.line(
                    f"持仓无成交或等待转换共 {stats['stale_days']} 日。按公告处理了 {stats['exchanges']} 笔合并转换和 {stats['liquidations']} 笔 ETF 清算分配。{stats['delistings']} 笔其他股票终止上市按零回收计。",
                    True,
                )
            )
        return lines

    def scenario(self, label, **changes):
        try:
            if self.combined and ("frequency" in changes or "stress" in changes):

                def altered(s):
                    options = (
                        dict(frequency="once")
                        if "frequency" in changes
                        else dict(slippage_bps=min(D(100), s.study.slippage_bps + 5))
                    )
                    return s.model_copy(update=dict(study=s.study.model_copy(update=options)))

                changes = dict(sleeves=[altered(s) for s in self.spec.sleeves])
            copy = self.spec.model_copy(update=changes)
            stats = self.run(copy, self.market)["stats"]
        except Problem as exc:
            return self.line(f"{label}未完成。{exc}", True)
        return self.line(
            f"{label}累计 {pct(stats['return_pct'])}，最大回撤 {pct(stats['max_drawdown'])}，成本 {yuan(stats['trade_cost'])}。"
        )

    def passive(self):
        return [self.scenario("仅在期初按同一规则建仓并持有，", frequency="once")]

    def periods(self):
        curve = self.result["curve"]
        if len(curve) < 120:
            return [self.line("样本少于 120 个交易日，暂不分段。", True)]
        if self.combined:
            half = len(curve) // 2
            return [
                self.scenario(
                    f"{part[0]['day']} 至 {part[-1]['day']} 各子策略重新建仓，",
                    start=part[0]["day"],
                    end=part[-1]["day"],
                )
                for part in (curve[:half], curve[half:])
            ] + [self.line("两段均为样本内复测，不是未见数据上的表现。", True)]
        split = partition(self.spec, self.market, curve[len(curve) // 2 - 1]["day"], self.result)
        if not split["ok"]:
            return [
                self.line(f"截断至 {split['through']} 后回放结果不一致。暂勿使用该结果。", True)
            ]
        checks = [
            self.line(
                f"移除 {split['through']} 后的日线和权益记录后重跑。此前选股与目标、委托、权益事件及每日资产完全一致。该检验不能排除底层数据事后修订。"
            )
        ]
        for part in [split["early"], split["later"]]:
            if part is None:
                checks.append(self.line("后段不能独立建仓。" + split["issue"], True))
                continue
            stats = part["stats"]
            checks.append(
                self.line(
                    f"{part['start']} 至 {part['end']} 独立建仓，累计 {pct(stats['return_pct'])}，最大回撤 {pct(stats['max_drawdown'])}，成本 {yuan(stats['trade_cost'])}。"
                )
            )
        return checks + [
            self.line("两段均为样本内复测。若看过结果再调参数，仍需独立样本验证。", True)
        ]

    def costs(self):
        if self.combined:
            return [
                self.line(f"成交成本合计 {yuan(self.result['stats']['trade_cost'])}。"),
                self.scenario("各子策略滑点增加 5 bp（最高 100 bp）后，", stress=True),
            ]
        stress = min(D(100), self.spec.slippage_bps + 5)
        return [
            self.line(
                f"基准设置下双边成交额 {yuan(self.result['stats']['turnover'])}，佣金、税费和滑点合计 {yuan(self.result['stats']['trade_cost'])}。"
            ),
            self.scenario(f"单边滑点设为 {stress} bp 后，", slippage_bps=stress),
        ]

    def sources(self):
        summary = self.market.summary
        sources = [
            self.line(
                f"米筐 {summary['edition']} 月度版，截止 {summary['last']}，沪深股票生命周期含 {summary['delisted']} 个终止上市代码。日线无法重现集合竞价真实排队。"
            ),
            fact(
                "本机按交易所名单独立核对在市区间。当下筛选页的估值和财报快照不回填历史。",
                "米筐公开日线说明",
                day=summary["last"],
                url=summary["links"]["米筐日级回测数据说明"],
            ),
        ]
        rules = [s.study for s in self.spec.sleeves] if self.combined else [self.spec]
        if any(s.selector and s.selector.financial for s in rules):
            data = self.market.financial.summary
            sources.append(
                fact(
                    "历史财报按公告日和版本日取较晚者，从下一交易日计入信号。"
                    "股本采用历史记录，原始披露及后续更正可能不全。核验未覆盖供应商事后改写的数值。",
                    "本机历史财报 · " + data["fingerprint"][:10],
                    day=min(self.day, data["through"]),
                    url=data["sources"]["实际披露日"],
                    level="watch",
                )
            )
        return sources
