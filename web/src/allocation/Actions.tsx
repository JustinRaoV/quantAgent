import { useEffect, useState } from "react"
import { ArrowRight, CheckCircle2, FileDown, FileJson, LockKeyhole, Trash2 } from "lucide-react"
import { api, err, saveBlob } from "../core/http"
import { Button, ErrorLine, IconButton, Modal, useAction, useDesk } from "../ui"
import {
  fileCSV,
  isBasket,
  label,
  root,
  yuan,
  type AllocationData,
  type Recipe,
  type Recorded,
  type Replay,
  type Span,
  type Watch,
} from "./model"

export function useOpenStudy(d: AllocationData) {
  const { navigate, open } = useDesk()
  return (study: Recipe, join = false) => {
    const fingerprint = d.market?.fingerprint
    if (!fingerprint) return
    const signatures = { PANEL: fingerprint }
    if (!isBasket(study) && join) {
      navigate("策略组合")
      open({ name: "allocationJoin", study })
    } else {
      navigate(isBasket(study) ? "策略组合" : "策略工作台")
      open({
        name: "revisit",
        experiment: isBasket(study)
          ? { study, fingerprints: signatures }
          : { study, fingerprints: signatures },
      })
    }
  }
}
export function Export({
  data,
  span,
  id,
  other,
  close,
}: {
  data: Recorded
  span: Span
  id: string
  other: string
  close: () => void
}) {
  const { report } = data
  function daily() {
    const { paths, calendar, rows } = report
    fileCSV(
      [
        ["交易日", label(rows[id]), label(rows[other])],
        ...calendar[span].map((date, i) => [date, paths[id][span][i] / 100, paths[other][span][i] / 100]),
      ],
      "每日资产-" + span,
    )
  }
  function all() {
    fileCSV(
      [
        [
          "方案",
          "代码",
          "区间",
          "首日",
          "末日",
          "本金",
          "期末资产",
          "累计收益%",
          "年化收益%",
          "最大回撤%",
          "年化波动%",
          "交易成本",
          "双倍成本收益%",
          "日均现金%",
          "较月调后段月均差(点)",
          "联合下界3月",
          "联合上界3月",
          "联合下界6月",
          "联合上界6月",
          "回放指纹",
        ],
        ...data.catalog.flatMap((item) =>
          (["early", "late", "full"] as const).map((w) => {
            const r = report.rows[item.id],
              s = r[w],
              test = w === "late" ? r.reference : undefined
            return [
              label(r),
              r.id,
              w,
              s.start,
              s.end,
              s.initial,
              s.ending,
              s.return_pct,
              s.cagr,
              s.max_drawdown,
              s.volatility,
              s.trade_cost,
              s.stress.return_pct,
              s.cash,
              test?.monthly,
              test?.bands[0]?.low,
              test?.bands[0]?.high,
              test?.bands[1]?.low,
              test?.bands[1]?.high,
              s.run_id,
            ]
          }),
        ),
      ],
      "资产配置全表",
    )
  }
  function download() {
    saveBlob(
      new Blob([JSON.stringify({ templates: data.templates, report })], { type: "application/json" }),
      "配置研究-" + report.id.slice(0, 8) + ".json",
    )
  }
  function trials() {
    const bands = report.tests.methods.block_months
    const years = report.rows[id].years.map((y) => y.year)
    fileCSV(
      [
        [
          "策略代码",
          "方案",
          "对照代码",
          "对照",
          "比较类型",
          "前段差(点)",
          "后段差(点)",
          "全程差(点)",
          "前段双倍成本差(点)",
          "后段双倍成本差(点)",
          "独立年领先次数",
          ...years.map((y) => y + "年独立差(点)"),
          "后段月均差(点)",
          ...bands.flatMap((n) =>
            ["联合下界", "联合上界", "标准误", "单项p", "联合p"].map((x) => n + "月块" + x),
          ),
          "全条件通过",
        ],
        ...data.catalog.flatMap(({ id: key }) => {
          const q = report.rows[key]
          return [q.reference, q.matched].flatMap((t) =>
            t
              ? [
                  [
                    key,
                    label(q),
                    t.control,
                    label(report.rows[t.control]),
                    t.kind === "matched" ? "同预算宽基" : "四等份月调",
                    t.delta.early,
                    t.delta.late,
                    t.delta.full,
                    t.stress.early,
                    t.stress.late,
                    t.wins,
                    ...t.years,
                    t.monthly,
                    ...t.bands.flatMap((b) => [b?.low, b?.high, b?.se, b?.single, b?.adjusted]),
                    t.consistent ? 1 : 0,
                  ],
                ]
              : [],
          )
        }),
      ],
      "配置研究-配对检验",
    )
  }
  function funded() {
    fileCSV(
      [
        [
          "方案代码",
          "方案",
          "起投日",
          "末日",
          "期末资产元",
          "净收益%",
          "最大回撤%",
          "最低收盘资产元",
          "谷底日期",
          "本金最大损失元",
          "成本元",
          "成交笔数",
          "平均现金%",
          "复算指纹",
        ],
        ...data.catalog.flatMap((item) =>
          (report.sensitivities?.rows[item.id].first_year ?? []).map((s) => [
            item.id,
            label(item),
            s.start,
            s.end,
            s.ending,
            s.return_pct,
            s.max_drawdown,
            s.lowest,
            s.low_date,
            s.principal_loss,
            s.trade_cost,
            s.trades,
            s.cash,
            s.run_id,
          ]),
        ),
      ],
      "配置研究-起投首年",
    )
  }
  return (
    <Modal title="导出模拟研究" subtitle="仅包括公开市场模拟数据，不含私人持仓" onDismiss={close}>
      <div className="aa-export">
        <button onClick={daily}>
          <FileDown />
          <span>
            当前两条净值曲线<small>CSV　每日收盘资产，人民币元</small>
          </span>
        </button>
        <button onClick={all}>
          <FileDown />
          <span>
            全部方案与历史区间<small>CSV　{data.catalog.length} 个方案，三个区间与参照差异</small>
          </span>
        </button>
        <button onClick={trials}>
          <FileDown />
          <span>
            全部配对检验<small>CSV　{report.tests.contrasts} 组比较，含宽基对照、联合区间与 p 值</small>
          </span>
        </button>
        {report.sensitivities?.rows[id].first_year && (
          <button onClick={funded}>
            <FileDown />
            <span>
              各月起投首年明细<small>CSV　每次从 10 万元开始，含首年最低余额和成本</small>
            </span>
          </button>
        )}
        <button onClick={download}>
          <FileJson />
          <span>
            研究明细与复算参数<small>JSON　含每日资产（分）、预设、风险和检验</small>
          </span>
        </button>
      </div>
    </Modal>
  )
}

export function ConfirmWatch({
  data,
  study,
  close,
  done,
}: {
  data: AllocationData
  study: Recipe
  close: () => void
  done: () => void
}) {
  const { error, busy, run } = useAction()
  return (
    <Modal title="锁定前瞻观察" onDismiss={close}>
      <div className="aa-text">
        <div className="aa-review">
          <LockKeyhole />
          <div>
            <b>{study.name}</b>
            <p>模拟本金 {yuan(+study.capital)}</p>
          </div>
        </div>
        <p>
          本次记录固定配置、费用和调仓规则。从下个自然月起观察 12
          个月，以四等份月调为参照。每次同步本机历史库后可在这里复算。
        </p>
        <p>
          观察方案与策略库独立，后续编辑不会改写它。底层行情和财报仍可能修订。不会连接账户、提交订单或发起定时任务。
        </p>
        <div className="modal-footer">
          <ErrorLine error={error} />
          <Button tone="quiet" onClick={close} disabled={busy}>
            取消
          </Button>
          <Button
            tone="solid"
            busy={busy}
            onClick={() =>
              run(async () => {
                await api(root + "/watch", { study, fingerprint: data.market?.fingerprint })
                done()
              })
            }
          >
            确认锁定
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function Watches({
  onLock,
  view,
  enabled,
}: {
  onLock: () => void
  view: (v: Replay) => void
  enabled: boolean
}) {
  const [items, load] = useState<Watch[]>()
  const [target, set] = useState<Watch>()
  const [detail, show] = useState("")
  const { busy, error, run, setError } = useAction()
  useEffect(() => {
    let ok = true
    api<Watch[]>(root + "/watch")
      .then((v) => {
        if (ok) load(v)
      })
      .catch((e) => {
        if (ok) setError(err(e))
      })
    return () => {
      ok = false
    }
  }, [setError])
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>从未来的新行情验证</h3>
          <small>按锁定参数独立模拟 12 个月。同步历史库后查看，不使用实际持仓。</small>
        </div>
        <Button tone="soft" disabled={!enabled} onClick={onLock}>
          <LockKeyhole />
          锁定当前方案
        </Button>
      </div>
      {!target && <ErrorLine error={error} />}
      {detail && (
        <p className="aa-note" role="status">
          {detail}
        </p>
      )}
      {!items?.length && (
        <p className="aa-note">
          {items ? "还没有观察方案。选定一种配法后，可在此记录参数和起点。" : "正在读取观察记录…"}
        </p>
      )}
      {items?.map((x) => {
        const p = x.parameters
        return (
          <div key={x.id} className="aa-watch">
            <CheckCircle2 />
            <div>
              <h3>{p.study.name}</h3>
              <small>
                {p.first} 至 {p.last} · {yuan(+p.study.capital)} · {x.id.slice(0, 10)}
              </small>
            </div>
            <Button
              tone="link"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  const v = await api<
                    | { waiting: true; start: string; through: string }
                    | ({ waiting: false; complete: boolean } & Replay)
                  >(root + "/watch/" + x.id)
                  if (v.waiting)
                    show(
                      p.study.name +
                        " 从 " +
                        v.start +
                        " 起观察。本机历史库截至 " +
                        v.through +
                        "，尚不足两个新交易日。",
                    )
                  else {
                    show("")
                    view(v)
                  }
                })
              }
            >
              查看进度
              <ArrowRight />
            </Button>
            <IconButton
              title={"移除观察 " + p.study.name}
              disabled={busy}
              onClick={() => {
                setError("")
                set(x)
              }}
            >
              <Trash2 />
            </IconButton>
          </div>
        )
      })}
      {target && (
        <Modal title="移除观察记录？" onDismiss={() => set(undefined)}>
          <p>将删除「{target.parameters.study.name}」的参数与原定观察起点。策略库中的方案不受影响。</p>
          <div className="modal-footer">
            <ErrorLine error={error} />
            <Button tone="quiet" onClick={() => set(undefined)}>
              取消
            </Button>
            <Button
              busy={busy}
              tone="danger"
              onClick={() =>
                run(async () => {
                  await api(root + "/watch/" + target.id, {}, "DELETE")
                  load(items?.filter((x) => x.id !== target.id))
                  set(undefined)
                  show("")
                })
              }
            >
              移除记录
            </Button>
          </div>
        </Modal>
      )}
    </>
  )
}
