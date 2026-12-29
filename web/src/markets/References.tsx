import { useEffect, useMemo, useState } from "react"
import { RefreshCw, RotateCcw } from "lucide-react"
import { api, err } from "../core/http"
import { color, fmt } from "../core/format"
import { Button, ErrorLine, External, Hint, Modal, useAction, useDesk } from "../ui"
import { sign, stamp, tone, type Update } from "./model"
import { windowed, type Plot, type Zoom } from "./plot"
import { Interactive } from "./Interactive"

const guides = {
  UST: {
    label: "美国国债 · 10 年",
    source: "美国财政部",
    unit: "%",
    digits: 2,
    field: 4,
    note: "美国国债各期限收益率，按美国当地日期。利率上升或下降不代表债券基金的涨跌幅。",
  },
  CGB5Y: {
    label: "中国国债 · 10 年",
    source: "中债",
    unit: "%",
    digits: 4,
    field: 4,
    note: "中债国债收益率曲线。中国与美国国债的计价币种、利率和交易日不同。",
  },
  AU9999: {
    label: "上金所 · Au99.99",
    source: "上海黄金交易所",
    unit: " 元/克",
    digits: 2,
    field: 0,
    note: "Au99.99 以元/克展示每日收盘价。黄金 ETF 按份报价，折溢价以基金同日单位净值为准。",
  },
  USDCNY: {
    label: "美元兑人民币",
    source: "欧洲中央银行",
    unit: "",
    digits: 4,
    field: 0,
    note: "1 美元对应的人民币数量，由欧洲央行欧元参考汇率交叉换算。实际结售汇价格以银行为准。",
  },
}
export type Benchmark = keyof typeof guides
interface Curve {
  key: Benchmark
  fetched: string
  url: string
  labels: string[]
  points: { day: string; values: string[] }[]
}
interface Context {
  series: Partial<Record<Benchmark, Curve>>
  issues: string[]
}

const value = (curve: Curve, i: number, n = 0) => curve.points.at(-1 - n)?.values[i]
function Change({
  curve,
  i,
  period,
  unit = true,
}: {
  curve: Curve
  i: number
  period: number
  unit?: boolean
}) {
  const a = value(curve, i),
    b = value(curve, i, period)
  if (a == null || b == null) return <>—</>
  const rates = guides[curve.key].field !== 0
  const delta = Number((rates ? (+a - +b) * 100 : (+a / +b - 1) * 100).toFixed(2))
  return (
    <span className={tone(delta)} title={"相对 " + curve.points.at(-1 - period)!.day}>
      {sign(delta, rates && Number.isInteger(delta) ? 0 : 2, unit ? (rates ? " bp" : "%") : "")}
    </span>
  )
}

function Snapshot({
  id,
  curve,
  active,
  on,
}: {
  id: Benchmark
  curve?: Curve
  active: boolean
  on: () => void
}) {
  const def = guides[id]
  return (
    <button type="button" className="m-reference" aria-pressed={active} onClick={on}>
      <span>{def.label}</span>
      {curve ? (
        <>
          <strong>
            {fmt(value(curve, def.field), def.digits)}
            <small>{def.unit}</small>
          </strong>
          <div>
            <Change curve={curve} i={def.field} period={1} />
            <time>{curve.points.at(-1)?.day}</time>
          </div>
        </>
      ) : (
        <strong>
          — <small>尚未下载</small>
        </strong>
      )}
    </button>
  )
}

function CurveView({ curve }: { curve: Curve }) {
  const { key, labels, points } = curve
  const { digits, source, note, field } = guides[key]
  const rates = !!field
  const [term, setTerm] = useState(rates)
  const [months, range] = useState(3)
  const [zoom, select] = useState<Zoom | null>(null)
  const [tenor, choose] = useState(4)
  const { data } = useDesk()
  const end = points.at(-1)!.day
  const old = Date.parse(data.today) - Date.parse(end) > 7 * 86400000
  const plot = useMemo<Plot>(() => {
    if (term) {
      const previous = points.length > 20 ? 20 : 1
      return {
        days: labels,
        labels: labels.map((s) => s.replaceAll(" ", "")),
        marker: tenor,
        scale: "rate",
        lines: [0, previous].map((offset, i) => {
          const row = points.at(-1 - offset)!
          return {
            name: row.day,
            values: row.values.map(Number),
            stroke: i ? "var(--bench-line)" : "var(--line)",
            digits,
            dotted: !!i,
          }
        }),
      }
    }
    const rows = windowed(points, months, zoom)
    return {
      days: rows.map((p) => p.day),
      scale: rates ? "rate" : "level",
      lines: (rates ? [tenor, ...[2, 3, 4, 5].filter((i) => i !== tenor).slice(-3)] : [0]).map((i, j) => ({
        name: labels[i],
        values: rows.map((row) => Number(row.values[i])),
        stroke: color(j),
        digits,
      })),
    }
  }, [digits, labels, points, term, months, zoom, rates, tenor])
  return (
    <>
      {old && <Hint kind="warn">最近数据距今已超过 7 天，请核对发布日并更新。</Hint>}
      <div className="m-toolbar">
        {rates ? (
          <div className="m-nav" role="group" aria-label="收益率图表">
            <button aria-pressed={term} onClick={() => setTerm(true)}>
              期限曲线
            </button>
            <button aria-pressed={!term} onClick={() => setTerm(false)}>
              历史走势
            </button>
          </div>
        ) : (
          <h3>
            {labels[0]} · {key === "AU9999" ? "元/克" : "元/美元"}
          </h3>
        )}
        {term ? (
          <span className="small">与前 {points.length > 20 ? 20 : 1} 期比较 · 各期限等距</span>
        ) : (
          <div className="m-range">
            {zoom && (
              <button aria-label="恢复区间" onClick={() => select(null)}>
                <RotateCcw />
              </button>
            )}
            {[1, 3, 0].map((n) => (
              <button
                key={n}
                aria-pressed={!zoom && n === months}
                onClick={() => {
                  range(n)
                  select(null)
                }}
              >
                {n ? n + "个月" : "全部"}
              </button>
            ))}
          </div>
        )}
      </div>
      <Interactive data={plot} candles={false} zoom={select} tall={false} />
      <div className="m-plot-foot">
        <span>
          {term
            ? "基点 bp · 100 bp = 1 个百分点"
            : plot.days[0] + " — " + plot.days.at(-1) + " · " + plot.days.length + " 个观测日"}
        </span>
        <External href={curve.url}>{source}</External>
      </div>
      {rates && (
        <div className="m-yields">
          <table aria-label={source + "国债收益率"}>
            <thead>
              <tr>
                <th scope="col">期限</th>
                <th scope="col">{end}</th>
                <th scope="col" title={points.at(-2)?.day}>
                  上期
                </th>
                {[1, 5, 20].map((n) => (
                  <th scope="col" title={"较 " + n + " 个发布日前的变动（bp）"} key={n}>
                    {n} 期变动
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {labels.map((l, i) => (
                <tr key={l} className={!term && tenor === i ? "on" : ""}>
                  <th scope="row">
                    <button
                      type="button"
                      title={"查看 " + l + " 历史走势"}
                      onClick={() => {
                        choose(i)
                        setTerm(false)
                      }}
                    >
                      {l}
                    </button>
                  </th>
                  <td>{fmt(value(curve, i), digits)}%</td>
                  <td>{fmt(value(curve, i, 1), digits)}%</td>
                  {[1, 5, 20].map((n) => (
                    <td key={n}>
                      <Change curve={curve} i={i} period={n} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="m-ref-note">
        {note} 数据读取于 {stamp(curve.fetched)}（北京）。
      </p>
    </>
  )
}

export function References({ initial = "UST" }: { initial?: Benchmark }) {
  const [id, activate] = useState<Benchmark>(initial)
  const [cache, set] = useState<Context>()
  const [failure, fail] = useState("")
  const [issues, warn] = useState<string[]>([])
  const { run, busy, error } = useAction()
  const { notify } = useDesk()
  useEffect(() => {
    let live = true
    void api<Context>("markets/context")
      .then((v) => {
        if (live) set(v)
      })
      .catch((e) => {
        if (live) fail(err(e))
      })
    return () => {
      live = false
    }
  }, [])
  const refresh = () =>
    run(async () => {
      const result = await api<Update>("markets/context", {})
      window.dispatchEvent(new Event("qa-reference-updated"))
      set(await api<Context>("markets/context"))
      fail("")
      warn(result.issues)
      if (result.updated.length) notify("已更新 " + result.updated.length + " 组市场参考")
    })
  const curve = cache?.series[id]
  return (
    <Modal wide title="市场参考" subtitle="利率、黄金与汇率 · 按各市场发布日展示，独立于资产记账">
      <div className="m-refs">
        <div className="m-ref-snapshots" role="group" aria-label="选择参考市场">
          {(Object.keys(guides) as Benchmark[]).map((k) => (
            <Snapshot key={k} id={k} active={id === k} curve={cache?.series[k]} on={() => activate(k)} />
          ))}
        </div>
        <ErrorLine error={failure || error} />
        {[...new Set([...(cache?.issues ?? []), ...issues])].map((msg) => (
          <Hint kind="warn" key={msg}>
            {msg}
          </Hint>
        ))}
        {curve ? (
          <CurveView key={id} curve={curve} />
        ) : (
          !failure && (
            <div role="status" className="m-pending">
              {cache ? "尚无本地数据，请联网更新市场参考。" : "读取本机缓存…"}
            </div>
          )
        )}
        <div className="m-ref-actions">
          <span>仅查询公开数据 · 不写入账户或策略</span>
          <Button tone="soft" busy={busy} disabled={!cache && !failure} onClick={refresh}>
            {!busy && <RefreshCw />}
            {busy ? "正在更新" : "更新市场参考"}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
