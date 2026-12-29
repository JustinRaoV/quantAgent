import { useState } from "react"
import { RotateCcw } from "lucide-react"
import { CompareStats, Composition, Note, Panel, Pick, Plot, Switch, Table } from "./Elements"
import { money, rate, shift, simulate, track, type Report, type Weights } from "./model"
const universe = ["ndx", "div", "broad", "gold", "cn5", "cn7", "us7", "us20", "cn1", "cn10p"]
const frequencies = { "1": "每月", "3": "每季", "6": "每半年", "12": "每年" }
const fees = { "0": "不计成本", "1": "参考成本", "2": "双倍参考成本" }
const views = ["资产", "回撤"] as const
const asWeights = (plan: Weights) => Object.fromEntries(universe.map((k) => [k, String(plan[k] ?? 0)]))
type Props = { d: Report; initial: string; control: string }

export function Custom({ d, initial, control }: Props) {
  const [preset, base] = useState(initial)
  const [compare, other] = useState(control)
  const [values, edit] = useState(() => asWeights(d.plans[initial]))
  const [from, begin] = useState(d.months[0])
  const [to, end] = useState(d.months.at(-1)!)
  const [freq, change] = useState("1")
  const [fee, charge] = useState("0")
  const [flat, stress] = useState(false)
  const [mode, set] = useState<(typeof views)[number]>("资产")
  function apply(k: string) {
    base(k)
    edit(asWeights(d.plans[k]))
  }
  const weights = Object.fromEntries(universe.map((k) => [k, Number(values[k])]))
  const total = Math.round(Object.values(weights).reduce((a, b) => a + b, 0) * 100) / 100
  const invalid =
    Object.values(values).some((v) => v !== "" && !/^(?:\d{1,3})(?:\.\d{1,2})?$/.test(v)) || total > 100
  const w = { ...weights, cash: 100 - total }
  const start = d.months.indexOf(from),
    after = d.months.indexOf(to) + 1
  const periods = d.months.slice(start, after)
  const times = [shift(from, -1), ...periods]
  const titles = ["自选配置", d.names[compare]]
  const pair = invalid
    ? []
    : [w, d.plans[compare]].map((plan) =>
        track(simulate(d, plan, start, after, Number(freq), Number(fee), flat)),
      )
  const options = Object.fromEntries(d.order.map((k) => [k, d.names[k]]))
  return (
    <div className="cy-custom">
      <Panel
        title="目标权重"
        sub="10 万元 · 未分配金额留作现金"
        actions={
          <button className="cy-link" onClick={() => apply(preset)}>
            <RotateCcw />
            还原比例
          </button>
        }
      >
        <Pick active={preset} options={options} label="载入配置比例" set={apply} />
        {(initial !== preset || control !== compare) && (
          <div>
            <button
              className="cy-link"
              onClick={() => {
                apply(initial)
                other(control)
              }}
            >
              载入持有体验当前两项
            </button>
          </div>
        )}
        <div className="cy-inputs">
          {universe.map((k) => (
            <label key={k}>
              {d.assets[k]}
              <span>
                <input
                  aria-label={d.assets[k] + "权重"}
                  type="number"
                  inputMode="decimal"
                  min="0"
                  max="100"
                  step="0.01"
                  value={values[k]}
                  onChange={(e) => edit({ ...values, [k]: e.target.value })}
                />{" "}
                %
              </span>
            </label>
          ))}
          <b>
            剩余现金{" "}
            <span>{invalid ? "—" : money((d.capital * w.cash) / 100) + " · " + rate(w.cash, 2)}</span>
          </b>
        </div>
      </Panel>
      <div className="cy-custom-main">
        <Panel
          title="同条件试算"
          sub="选择对照，修改参数后两边同步重算"
          actions={<Pick label="自选对照" active={compare} options={options} set={other} />}
        >
          <div className="cy-input-bar">
            <Pick
              label="起始收益月"
              active={from}
              set={begin}
              options={Object.fromEntries(d.months.slice(0, after - 11).map((k) => [k, k]))}
            />
            <span>至</span>
            <Pick
              label="结束收益月"
              active={to}
              set={end}
              options={Object.fromEntries(d.months.slice(start + 11).map((k) => [k, k]))}
            />
            <Pick label="调仓频率" active={freq} options={frequencies} set={change} />
            <Pick label="模拟成本" active={fee} options={fees} set={charge} />
          </div>
          <label className="cy-check">
            <input type="checkbox" checked={flat} onChange={(e) => stress(e.target.checked)} />
            剔除纳指与黄金的区间长期涨幅，保留月度波动
          </label>
          {invalid ? (
            <div className="cy-error" role="alert">
              权重合计 {rate(total)}。请输入非负数，最多两位小数，合计不超过 100%。
            </div>
          ) : (
            <>
              <CompareStats pair={pair} labels={titles} />
              <Plot
                title={(flat ? "零涨幅压力 · " : "") + mode}
                lines={pair.map((v, i) => ({
                  name: titles[i],
                  values: mode === "资产" ? v.balance : v.loss,
                }))}
                times={times}
                zero={mode === "回撤"}
                format={mode === "资产" ? money : rate}
                exportName={"自选配置_" + mode}
              />
              <div className="cy-split">
                <strong>自选比例</strong>
                <Switch active={mode} choices={views} set={set} label="自选图表" />
              </div>
              <Composition d={d} title="自选比例" w={w} />
            </>
          )}
          <Note>
            按自然年对齐调仓，允许碎份。参考成本为非现金年费 0.4% 和买卖单边
            0.04%。剔除涨幅使用事后均值。这里的配置只在当前页试算，不会修改计划。
          </Note>
        </Panel>
        {!invalid && (
          <Panel title="从高点开始，回本要多久">
            <Table label="自选回撤" head={["配置", "高点", "低点", "收复前高", "跌幅"]}>
              {pair.map((x, i) => (
                <tr key={i}>
                  <th scope="row">{titles[i]}</th>
                  <td>{x.trough ? times[x.peak] : "—"}</td>
                  <td>{x.trough ? times[x.trough] : "—"}</td>
                  <td>{!x.trough ? "—" : x.back < 0 ? "尚未收复" : times[x.back]}</td>
                  <td>{rate(x.drawdown)}</td>
                </tr>
              ))}
            </Table>
          </Panel>
        )}
      </div>
    </div>
  )
}
