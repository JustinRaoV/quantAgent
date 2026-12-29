import { useState, type CSSProperties } from "react"
import { ArrowRight, Download, Plus, X } from "lucide-react"
import { Button } from "../ui"
import { fmt, pct } from "../core/format"
import { encode, saveCsv } from "../csv"
import { features, percent, type Feature, type Study } from "../equity/model"
import { label, num, range, reasonText, bp, prob, phases, type Split, type Report } from "./model"

export function Weights({
  report: r,
  inspect,
  replay,
}: {
  report: Report
  inspect: (k: Feature) => void
  replay: (s: Study) => void
}) {
  const fit = r.fit
  const [list, compare] = useState<Feature[]>(fit.fields.slice())
  const [focus, choose] = useState<Feature>(fit.fields[0] ?? r.fields[0])
  const c = (x: Feature, y: Feature) => fit.correlations[r.fields.indexOf(x)][r.fields.indexOf(y)]
  const related = r.fields
    .filter((k) => k !== focus && c(k, focus) != null)
    .sort((a, b) => Math.abs(c(b, focus)!) - Math.abs(c(a, focus)!))
  const items = fit.fields
  const save = () =>
    saveCsv(
      [
        encode(["训练期平均秩相关", ...r.fields.map(label)]),
        ...r.fields.map((k, i) => encode([label(k), ...fit.correlations[i]])),
      ],
      "训练相关_" + r.id.slice(0, 10) + ".csv",
    )
  return (
    <div className="os-weights">
      <section className="os-box">
        <div className="os-flex">
          <h2>
            因子权重<small>{range(fit.from_day, fit.through)} 训练</small>
          </h2>
          <span className="os-pill">仅学习一次</span>
        </div>
        <p>
          按训练期 ICIR 排序，去掉重复信号。每类最多 2 项，共入选 {items.length}{" "}
          项。权重用于股票评分，不代表资金占比。
        </p>
        {items.length > 0 && (
          <div className="os-scroll" role="region" tabIndex={0} aria-label="训练入选因子与权重">
            <table className="os-grid">
              <thead>
                <tr>
                  <th>训练入选</th>
                  <th>训练 IC</th>
                  <th>验证 IC</th>
                  {r.revealed && <th>留出 IC</th>}
                  <th>等权</th>
                  <th>收缩后</th>
                </tr>
              </thead>
              <tbody>
                {items.map((k, i) => (
                  <tr key={k} className={focus === k ? "os-act" : ""}>
                    <th>
                      <button onClick={() => choose(k)}>
                        {label(k)}
                        <small>
                          {features[k][4]} · {features[k][1] === "high" ? "偏高" : "偏低"}
                        </small>
                      </button>
                    </th>
                    <td>{num(r.phases.train.adjusted[k].ic)}</td>
                    <td>{num(r.phases.validation.adjusted[k].ic)}</td>
                    {r.phases.holdout && <td>{num(r.phases.holdout.adjusted[k].ic)}</td>}
                    <td>{pct(fit.equal[i], 2)}</td>
                    <td>
                      <b>{pct(fit.shrunk[i])}</b>
                      <i
                        className="os-weight-bar"
                        style={{ width: Math.min(100, fit.shrunk[i] * 2) + "%" }}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <p>
          {items.length < 2
            ? "少于两项，停止生成训练组合，仅保留对照组。"
            : fit.fallback
              ? "共同月份不足，回退到等权。"
              : "用 " +
                fit.joint +
                " 个共同月估计 IC 协方差，向对角阵收缩 50%。求非负最大 ICIR 权重，再与等权各占一半。单项上限为 " +
                fmt(Math.max(35, 100 / items.length), 1, 0) +
                "%。"}
        </p>
      </section>
      <section className="os-box">
        <div className="os-flex">
          <h2>训练期相关性</h2>
          <Button tone="link" onClick={save}>
            <Download />
            完整矩阵
          </Button>
        </div>
        <p>
          月度横截面打分秩相关的均值。绝对值 ≥ {r.design.correlation} 判为重合。可增删对比项，不会重新训练。
        </p>
        <div className="os-tags">
          {list.map((k) => (
            <button
              key={k}
              onClick={() => compare(list.filter((x) => x !== k))}
              aria-label={"移除对比 " + label(k)}
            >
              {label(k)}
              <X />
            </button>
          ))}
          {list.length < 8 && (
            <label>
              <Plus />
              增加对比
              <select
                aria-label="增加相关性对比"
                value=""
                onChange={(e) => {
                  const k = e.target.value as Feature
                  if (k) {
                    compare([...list, k])
                    choose(k)
                  }
                }}
              >
                <option value="">选因子</option>
                {r.fields
                  .filter((k) => !list.includes(k))
                  .map((k) => (
                    <option value={k} key={k}>
                      {label(k)}
                    </option>
                  ))}
              </select>
            </label>
          )}
        </div>
        {list.length > 0 && (
          <div className="os-scroll" role="region" tabIndex={0} aria-label="因子间训练相关性">
            <table className="os-grid os-matrix">
              <thead>
                <tr>
                  <th>因子</th>
                  {list.map((k, i) => (
                    <th title={label(k)} key={k}>
                      {i + 1}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {list.map((k, i) => (
                  <tr key={k}>
                    <th>
                      <button onClick={() => choose(k)} aria-pressed={k === focus}>
                        {i + 1}　{label(k)}
                      </button>
                    </th>
                    {list.map((q) => {
                      const v = c(k, q)
                      return (
                        <td
                          key={q}
                          title={label(k) + " × " + label(q)}
                          style={
                            {
                              "--level": Math.abs(v ?? 0) * 34 + 2 + "%",
                              "--hue": (v ?? 0) < 0 ? "var(--gold)" : "var(--line)",
                            } as CSSProperties
                          }
                        >
                          {k === q ? "1" : num(v, 2)}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="os-flex">
          <span className="os-small">蓝色同向，橙色反向 · 仅展示共同有效样本</span>
          <Button tone="link" onClick={() => compare(items.slice())}>
            恢复入选项
          </Button>
        </div>
      </section>
      <Omissions r={r} replay={replay} />
      <section className="os-box os-peers">
        <div className="os-flex">
          <h2>哪些因子重复了</h2>
          <label>
            查看
            <select
              aria-label="查看因子相关性"
              value={focus}
              onChange={(e) => choose(e.target.value as Feature)}
            >
              {r.fields.map((k) => (
                <option value={k} key={k}>
                  {label(k)}
                </option>
              ))}
            </select>
          </label>
          <Button tone="link" onClick={() => inspect(focus)}>
            查看 {label(focus)} 的证据
            <ArrowRight />
          </Button>
        </div>
        <p>
          {label(focus)} · {reasonText(fit.reasons[focus])}。以下按相关性绝对值排序，仅用训练期数据。
        </p>
        <div className="os-peer-grid">
          {related.slice(0, 8).map((k) => (
            <button key={k} onClick={() => choose(k)}>
              <b>{label(k)}</b>
              <strong className={Math.abs(c(focus, k)!) >= r.design.correlation ? "os-amber" : ""}>
                {num(c(focus, k))}
              </strong>
              <small>{reasonText(fit.reasons[k])}</small>
            </button>
          ))}
        </div>
        {!related.length && <p>没有可检验的共同样本。</p>}
      </section>
    </div>
  )
}

function Omissions({ r, replay }: { r: Report; replay: (s: Study) => void }) {
  const [part, set] = useState<Split>(r.revealed ? "holdout" : "validation")
  const original = r.portfolios[part]?.find((x) => x.key === "selected_shrunk")
  if (!original?.omissions) return null
  const lookup = (section: Split) =>
    r.portfolios[section]?.find((x) => x.key === "selected_shrunk")?.omissions
  const a = lookup("validation"),
    b = lookup("holdout")
  function save() {
    const data = [
      encode([
        "阶段",
        "移除因子",
        "单独拿掉后收益%",
        "拿掉后回撤%",
        "拿掉后交易成本",
        "保留时累计收益差百分点",
        "保留时月平均差",
        "月差95%下界",
        "月差95%上界",
        "BH q",
        "BY q",
        "实验",
        "回放",
      ]),
    ]
    for (const phase of ["validation", "holdout"] as const) {
      const rows = lookup(phase)
      if (rows)
        for (const k of r.fit.fields) {
          const v = rows[k]!
          data.push(
            encode([
              phases[phase],
              label(k),
              v.without,
              v.drawdown,
              v.cost,
              v.added,
              v.mean,
              v.low,
              v.high,
              v.q,
              v.by,
              r.id,
              v.run_id,
            ]),
          )
        }
    }
    saveCsv(data, "逐项移除_" + r.id.slice(0, 10) + ".csv")
  }
  return (
    <section className="os-box os-peers">
      <div className="os-flex">
        <h2>
          逐项移除检验<small>追加探索</small>
        </h2>
        <div className="os-actions">
          {b && (
            <div className="os-select" role="group" aria-label="移除检验阶段">
              {(["validation", "holdout"] as const).map((p) => (
                <button key={p} aria-pressed={part === p} onClick={() => set(p)}>
                  {phases[p]}
                </button>
              ))}
            </div>
          )}
          <Button tone="link" onClick={save}>
            <Download />
            导出
          </Button>
        </div>
      </div>
      <p>
        收缩加权组合在{phases[part]}的收益为 {percent(original.result.return_pct)}
        。每次拿掉一项，剩余权重按原比例分配，重新执行交易。保留贡献是完整组合减去拿掉该项后的累计收益，正值表示这一段保留它更好。
      </p>
      <div className="os-scroll" role="region" tabIndex={0} aria-label="逐项移除的回测">
        <table className="os-grid">
          <thead>
            <tr>
              <th>移除因子</th>
              <th>验证保留贡献</th>
              {b && <th>留出保留贡献</th>}
              <th>移除后收益</th>
              <th>移除后回撤</th>
              <th>平均月差</th>
              <th>月差 95% 区间</th>
              <th>BH q</th>
              <th>核对持仓</th>
            </tr>
          </thead>
          <tbody>
            {r.fit.fields.map((k) => {
              const d = original.omissions![k]!
              return (
                <tr key={k}>
                  <th>{label(k)}</th>
                  <td>{bp(a?.[k]?.added ?? null)}</td>
                  {b && <td>{bp(b[k]?.added ?? null)}</td>}
                  <td>{percent(d.without)}</td>
                  <td>{percent(d.drawdown)}</td>
                  <td>{bp(d.mean)}</td>
                  <td>
                    [{bp(d.low)}, {bp(d.high)}]
                  </td>
                  <td>{prob(d.q)}</td>
                  <td>
                    <button
                      className="os-open"
                      aria-label={"载入回测 · 移除" + label(k)}
                      onClick={() => replay(d.study)}
                    >
                      载入回测
                      <ArrowRight />
                    </button>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="os-small">
        差值单位为百分点。每段按入选因子数进行多重检验校正。单项移除可能改变整套持仓，各项贡献不能相加，结果也不参与重新筛选。
      </p>
    </section>
  )
}
