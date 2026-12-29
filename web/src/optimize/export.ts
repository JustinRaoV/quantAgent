import { encode, saveCsv } from "../csv"
import { features } from "../equity/model"
import { evidence, label, phases, reasonText, stageKeys, type Report, type Split, type Mode } from "./model"

const file = (r: Report, k: string) => "QuantAgent_" + k + "_" + r.slot + "_" + r.id.slice(0, 10) + ".csv"
export function factorsCsv(r: Report) {
  const rows = [
    encode([
      "阶段",
      "开始",
      "截止",
      "处理",
      "代码",
      "因子",
      "类别",
      "预设方向",
      "月均排名 IC",
      "月度 ICIR",
      "95%下界",
      "95%上界",
      "检验 p",
      "BH q",
      "BY q",
      "证据",
      "有效 IC 月",
      "总月",
      "覆盖率%",
      "平均样本数",
      "IC 正月%",
      "同样本原始 IC",
      "一年内行业版 IC",
      "新鲜行业有效月数",
      "去小市值 IC",
      "仅可成交 IC",
      "最高减最低百分点",
      "主板分界市值加权组差",
      "加权有效月",
      "加权差下界",
      "加权差上界",
      "加权差 BH q",
      "首组流出率%",
      "低分组%",
      "第二组%",
      "第三组%",
      "第四组%",
      "高分组%",
      "训练结果",
      "训练权重%",
      "实验",
      "数据版本",
    ]),
  ]
  for (const t of stageKeys) {
    const p = r.phases[t]
    if (!p) continue
    for (const m of ["raw", "adjusted"] as Mode[]) {
      for (const k of r.fields) {
        const s = p[m][k]
        rows.push(
          encode([
            phases[t],
            p.from_day,
            p.through,
            m === "raw" ? "raw" : r.design.control,
            k,
            label(k),
            features[k][4],
            features[k][1],
            s.ic,
            s.ir,
            s.low,
            s.high,
            s.p,
            s.q,
            s.by,
            s.confirmed == null ? "" : evidence(s),
            s.valid,
            s.periods,
            s.coverage,
            s.average_n,
            s.positive,
            s.matched,
            s.recent,
            s.recent_n,
            s.ex_small,
            s.entered,
            s.spread,
            s.weighted,
            s.weighted_n,
            s.weighted_low,
            s.weighted_high,
            s.weighted_q,
            s.turnover,
            ...s.groups,
            m === "adjusted" ? reasonText(r.fit.reasons[k]) : "",
            m === "adjusted" ? r.fit.shrunk[r.fit.fields.indexOf(k)] : null,
            r.id,
            r.fingerprint,
          ]),
        )
      }
    }
  }
  saveCsv(rows, file(r, "因子检验"))
}
export function monthsCsv(r: Report) {
  const rows = [
    encode([
      "阶段",
      "信号日",
      "开盘日",
      "月末",
      "代码",
      "因子",
      "原始IC",
      "调整IC",
      "原始价差百分点",
      "调整价差百分点",
      "原样本",
      "调整样本",
      "基础池",
      "开盘未买入",
      "缺收益",
      "行业版本",
      "发布日期",
      "分类未知",
      "市值未知",
      "实验",
    ]),
  ]
  for (const p of r.periods)
    r.fields.forEach((k, i) =>
      rows.push(
        encode([
          p.phase === "gap" ? "隔离" : phases[p.phase],
          p.signal,
          p.entry,
          p.end,
          k,
          label(k),
          p.raw_ic[i],
          p.ic[i],
          p.raw_spread[i],
          p.spread[i],
          p.raw_n[i],
          p.n[i],
          p.pool,
          p.blocked,
          p.missing,
          p.industry,
          p.issued,
          p.unknown_industry,
          p.unknown_cap,
          r.id,
        ]),
      ),
    )
  saveCsv(rows, file(r, "逐月IC"))
}
export function resultsCsv(r: Report) {
  const rows = [
    encode([
      "阶段",
      "开始",
      "结束",
      "策略",
      "名称",
      "成本假设",
      "初始资金",
      "期末资产",
      "收益%",
      "年化%",
      "最大回撤%",
      "年化波动%",
      "夏普",
      "最差月%",
      "盈利月",
      "平均现金%",
      "成交笔数",
      "年双边换手倍",
      "总摩擦",
      "佣金",
      "滑点",
      "过户费",
      "印花税",
      "红利税",
      "实验",
      "回放",
    ]),
  ]
  for (const split of ["validation", "holdout"] as Split[])
    for (const x of r.portfolios[split] ?? [])
      for (const a of [x.result, x.stress]) {
        rows.push(
          encode([
            phases[split],
            a.start,
            a.end,
            x.key,
            x.study.name,
            a === x.stress ? "佣金及滑点两倍" : "基准",
            r.design.capital,
            a.ending,
            a.return_pct,
            a.cagr,
            a.max_drawdown,
            a.volatility,
            a.sharpe,
            a.worst_month,
            a.positive_months,
            a.mean_cash,
            a.trade_count,
            a.turnover_year,
            a.trade_cost,
            ...["commission", "slippage", "transfer", "stamp", "dividend_tax"].map((k) => a.costs[k]),
            r.id,
            a.run_id,
          ]),
        )
      }
  saveCsv(rows, file(r, "组合实测"))
}
export function curvesCsv(r: Report, split: Split) {
  const lines = r.portfolios[split] ?? []
  const rows = [
    encode([
      "阶段",
      "日期",
      ...lines.flatMap(({ study }) => ["净值金额", "回撤%", "现金"].map((x) => study.name + " " + x)),
      "实验",
    ]),
  ]
  lines[0]?.result.curve.forEach(([day], i) =>
    rows.push(encode([phases[split], day, ...lines.flatMap(({ result }) => result.curve[i].slice(1)), r.id])),
  )
  saveCsv(rows, file(r, phases[split] + "每日净值"))
}
export function foldsCsv(r: Report) {
  const rows = [
    encode([
      "验证年",
      "训练截至",
      "因子权重",
      "回退等权",
      "阶段",
      "策略",
      "开始",
      "截至",
      "独立本金",
      "收益%",
      "最大回撤%",
      "总成本",
      "实验",
    ]),
  ]
  for (const f of r.folds)
    for (const [key, t] of Object.entries(f.tested))
      rows.push(
        encode([
          f.year,
          f.through,
          f.fields.map((k, i) => label(k) + " " + f.weights[i] + "%").join(" | "),
          f.fallback ? "是" : "否",
          f.year < +r.design.holdout.slice(0, 4) ? "验证" : "留出",
          key,
          t.start,
          t.end,
          r.design.capital,
          t.return_pct,
          t.max_drawdown,
          t.trade_cost,
          r.id,
        ]),
      )
  saveCsv(rows, file(r, "逐年验证"))
}

export function checksCsv(r: Report) {
  const checks = r.checks
  if (!checks) return
  const rows = [
    encode([
      "股票池与处理",
      "代码",
      "因子",
      "方向",
      "训练IC",
      "验证IC",
      "留出IC",
      "留出p",
      "留出BH_q",
      "留出BY_q",
      "留出方向与BH",
      "等权组差",
      "市值加权组差",
      "加权BH_q",
      "留出覆盖%",
      "十组通过数",
      "最大p",
      "跨口径BH_q",
      "跨口径BY_q",
      "实验",
    ]),
  ]
  for (const [title, table] of Object.entries(checks.rows)) {
    for (const k of r.fields) {
      const x = table[k],
        j = checks.joint[k]
      rows.push(
        encode([
          title,
          k,
          label(k),
          features[k][1],
          x.train,
          x.val,
          x.ic,
          x.p,
          x.q,
          x.by,
          x.confirmed ? "通过" : "未通过",
          x.spread,
          x.weighted,
          x.weighted_q,
          x.coverage,
          j.passes,
          j.p,
          j.q,
          j.by,
          checks.ids[title],
        ]),
      )
    }
  }
  saveCsv(rows, file(r, "跨口径复核"))
}
