import { Download } from "lucide-react"
import { useMemo, useState } from "react"
import { fmt, money } from "../core/format"
import { Button } from "../ui"
import { percent, tone } from "../equity/model"
import { encode, saveCsv } from "../csv"
import { CurveChart } from "./Curve"
import { foldsCsv } from "./export"
import { bp, label, range, type Report, type Strategy, type Trial } from "./model"

function download(r: Report, rows: Trial[]) {
  const data = [
    encode([
      "交易日",
      ...rows.flatMap((x) => [x.study.name + " 资产", x.study.name + " 回撤%", x.study.name + " 现金"]),
      "实验",
    ]),
  ]
  rows[0].result.curve.forEach(([d], i) =>
    data.push(encode([d, ...rows.flatMap((x) => x.result.curve[i].slice(1)), r.id])),
  )
  saveCsv(data, "跨年持仓_" + r.id.slice(0, 10) + ".csv")
}
function Carry({ rows, r }: { rows: Trial[]; r: Report }) {
  const [active, select] = useState<Strategy>("selected_shrunk")
  const row = rows.find((t) => t.key === active) ?? rows[0]
  const lines = useMemo(
    () => [row, ...rows.filter((t) => t !== row && (t.key === "benchmark" || t.key === "four_etfs"))],
    [rows, row],
  )
  const delta = row.result.vs_equal
  return (
    <div className="os-box">
      <div className="os-flex">
        <h2>
          跨年连续持仓<small>追加探索</small>
        </h2>
        <Button tone="link" onClick={() => download(r, rows)}>
          <Download />
          每日净值
        </Button>
      </div>
      <p>
        {range(r.design.validation, r.design.end)} 只在起点投入 {money(r.design.capital, "CNY", 0)}
        ，每年一月用前一年十一月及以前的完整月份重估。沿用原持仓、未结算权益和现金，包含原来分段时隔离的月份。这项比较在查看分年结果后增加。
      </p>
      <div className="os-scroll" role="region" tabIndex={0} aria-label="连续持仓结果">
        <table className="os-grid">
          <thead>
            <tr>
              <th>模拟方案</th>
              <th>连续累计收益</th>
              <th>固定首年权重</th>
              <th>年化</th>
              <th>最大回撤</th>
              <th>压力收益</th>
              <th>总成本</th>
              <th>期末资产</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((x) => (
              <tr key={x.key} className={x === row ? "os-act" : ""} onClick={() => select(x.key)}>
                <th>
                  <button onClick={() => select(x.key)} aria-pressed={x === row}>
                    {x.study.name}
                  </button>
                </th>
                <td className={tone(x.result.return_pct)}>{percent(x.result.return_pct)}</td>
                <td>{percent(x.frozen?.return_pct)}</td>
                <td>{percent(x.result.cagr)}</td>
                <td>{percent(x.result.max_drawdown)}</td>
                <td>{percent(x.stress.return_pct)}</td>
                <td>{money(x.result.trade_cost)}</td>
                <td>{money(x.result.ending, "CNY", 0)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="os-small">
        固定首年权重列只冻结因子和评分权重，股票仍按月重选。压力收益按两倍佣金、最低佣金和滑点重新撮合。
      </p>
      <CurveChart lines={lines} compact />
      {delta && (
        <p>
          与逐年重估等权组相比，平均月收益差为 {bp(delta.mean)} 个百分点，95% 分块区间 [{bp(delta.low)},{" "}
          {bp(delta.high)}]。
          {delta.low != null && delta.high != null && delta.low <= 0 && delta.high >= 0
            ? "区间含零，不能据此认定加权更好。"
            : ""}
        </p>
      )}
      {rows.length === 2 && <p>至少有一年入选不足两项，仅展示两组对照。</p>}
    </div>
  )
}
export function Forward({ report: r }: { report: Report }) {
  return (
    <div className="os-forward">
      <div className="os-box">
        <div className="os-flex">
          <h2>
            逐年向前验证<small>每年独立投入 {fmt(r.design.capital, 0)} 元</small>
          </h2>
          <Button tone="link" onClick={() => foldsCsv(r)}>
            <Download />
            逐年数据
          </Button>
        </div>
        <p>
          按年份扩展训练窗口，隔离上年 12
          月。每个年度独立从现金开始，全年数字不能连乘。最后一年仅算至实际截止日。
        </p>
        <div className="os-scroll" role="region" tabIndex={0} aria-label="独立年度结果">
          <table className="os-grid">
            <thead>
              <tr>
                <th>回放期</th>
                <th>训练截止</th>
                <th>300 ETF</th>
                <th>等权</th>
                <th>收缩加权</th>
                <th>股基混合</th>
                <th>加权回撤</th>
                <th className="os-left">当年学习的评分权重</th>
              </tr>
            </thead>
            <tbody>
              {r.folds.map((f) => (
                <tr key={f.year}>
                  <th>
                    {f.year}{" "}
                    <small>
                      {f.year < +r.design.holdout.slice(0, 4) ? "验证" : "留出"} ·{" "}
                      {f.tested.benchmark?.months} 月
                    </small>
                  </th>
                  <td>{f.through}</td>
                  {(["benchmark", "selected_equal", "selected_shrunk", "mixed_shrunk"] as const).map((k) => (
                    <td className={tone(f.tested[k]?.return_pct ?? null)} key={k}>
                      {percent(f.tested[k]?.return_pct)}
                    </td>
                  ))}
                  <td>{percent(f.tested.selected_shrunk?.max_drawdown)}</td>
                  <td className="os-left">
                    <div className="os-tags">
                      {f.fields.map((k, i) => (
                        <span key={k}>
                          {label(k)} {fmt(f.weights[i], 2, 0)}%
                        </span>
                      ))}
                      {f.fields.length < 2 ? "不足两项，跳过" : f.fallback ? "沿用等权" : ""}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="os-small">
          逐年重估时会纳入过去已经结束的验证或留出月份，和冻结首轮权重的分段实测回答不同问题。
        </p>
      </div>
      {r.continuous && <Carry rows={r.continuous} r={r} />}
    </div>
  )
}
