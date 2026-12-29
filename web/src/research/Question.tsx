import { useState, type Dispatch, type SetStateAction } from "react"
import {
  ArrowUp,
  BookOpenCheck,
  ChartPie,
  ChartNoAxesCombined,
  SlidersHorizontal,
  Globe2,
  Plus,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react"
import { type Run } from "../data"
import { Button, ErrorLine, IconButton, useAction, useDesk } from "../ui"

export function StrategyLabel({ id = "main" }: { id?: string }) {
  const { data } = useDesk()
  const target = data.strategies.find((s) => s.id === id)
  if (!target) return null
  return (
    <span className="strategy-label">
      {target.name}
      {target.archived ? "（已归档）" : ""} ·{" "}
    </span>
  )
}

export function Selector({
  value,
  change,
  single = false,
}: {
  value: string[]
  change: (v: string[]) => void
  single?: boolean
}) {
  const { data, open } = useDesk()
  return (
    <div className="row symbols">
      {value.map((s) => (
        <button className="symbol" key={s} type="button" onClick={() => change(value.filter((k) => k !== s))}>
          {s}
          <X />
        </button>
      ))}
      {(!value.length || (!single && value.length < 8)) && (
        <select value="" aria-label="选择研究标的" onChange={(e) => change([...value, e.target.value])}>
          <option value="" disabled>
            {value.length ? "再选标的" : "选择研究标的"}
          </option>
          {data.assets
            .filter((a) => !value.includes(a.symbol))
            .map((a) => (
              <option key={a.symbol} value={a.symbol}>
                {a.name} · {a.symbol}
              </option>
            ))}
        </select>
      )}
      <IconButton title="添加研究标的" onClick={() => open({ name: "newAsset" })}>
        <Plus />
      </IconButton>
    </div>
  )
}

export type ResearchDraft = { question: string; symbols: string[] }

export type DraftState = [ResearchDraft, Dispatch<SetStateAction<ResearchDraft>>]

export function Question({ parent, draft }: { parent?: Run; draft?: DraftState }) {
  const { data, ask, open } = useDesk()
  const [symbols, setSymbols] = useState<string[]>(parent?.request.symbols ?? draft?.[0].symbols ?? [])
  const experiment = parent?.request.experiment
  const etf = parent?.request.mode === "etf"
  const stock = parent?.request.mode === "stock"
  const [question, setQuestion] = useState(draft?.[0].question ?? "")
  const [online, setOnline] = useState(false)
  const { busy, run, error } = useAction()
  const presets = [
    { mode: "ask", text: "分析本月调仓偏差", hint: "核对目标权重与执行限制", icon: SlidersHorizontal },
    { mode: "risk", text: "检查持仓风险", hint: "检查集中度、回撤和储备", icon: ShieldCheck },
    { mode: "brief", text: "生成组合简报", hint: "汇总总账资产与收益", icon: ChartPie },
    { mode: "review", text: "复盘历史决定", hint: "追溯决策理由和最新报价", icon: BookOpenCheck },
  ]
  function submit(mode: string, q: string) {
    void run(async () => {
      if (mode === "ask" && !q.trim()) throw new Error("请先输入问题")
      if (experiment) await ask({ question: q, mode: "backtest", experiment, parent: parent?.id })
      else if (etf) await ask({ question: q, mode: "etf", symbols, online: false, parent: parent?.id })
      else if (stock) await ask({ question: q, mode: "stock", symbols, online: false, parent: parent?.id })
      else await ask({ question: q, mode, symbols, online, parent: parent?.id })
      // Send permissions are intentionally scoped to this one request.
      setOnline(false)
      if (draft && q === question)
        draft[1]((prev) => (prev === draft[0] ? { question: "", symbols: [] } : prev))
    })
  }
  return (
    <div className={parent ? "stack follow-up" : "stack"}>
      {!parent && (
        <>
          <div className="research-heading">
            <h2>
              <Sparkles />
              研究助理
            </h2>
            <p>
              {data.strategies.length > 0 && <>调仓使用「{data.strategy.name}」。</>}
              持仓和风险覆盖全部账户。回测复核从策略结果发起。
            </p>
          </div>
          <div className="research-actions">
            {presets.map(({ mode, text, hint, icon: Icon }) => (
              <button key={mode} disabled={busy} type="button" onClick={() => submit(mode, text)}>
                <Icon />
                <span>
                  <b>{text}</b>
                  <small>{hint}</small>
                </span>
              </button>
            ))}
          </div>
          <div className="row spread">
            <h3>自定义研究</h3>
            <Button tone="link" onClick={() => open({ name: "scenario" })}>
              <ChartNoAxesCombined />
              压力测试
            </Button>
          </div>
        </>
      )}
      {stock && (
        <div className="row wrapline etf-prompts" role="group" aria-label="股票研究方向">
          {["比较单季净利和去年同季", "核对同行市盈率与 ROE", "查看回撤和波动"].map((q) => (
            <Button key={q} tone="soft" disabled={busy} onClick={() => submit("stock", q)}>
              {q}
            </Button>
          ))}
        </div>
      )}
      {etf && (
        <div className="row wrapline etf-prompts" role="group" aria-label="继续核对公开资料">
          {[
            "核对折溢价和公告",
            "比较收益与回撤",
            "查看估值分位",
            "核对具体费率和规模",
            "对照基金分红与指数股息率",
            "比较基金重仓与持股重合度",
          ].map((q) => (
            <Button key={q} tone="soft" disabled={busy} onClick={() => submit("etf", q)}>
              {q}
            </Button>
          ))}
        </div>
      )}
      <form
        className="composer"
        onSubmit={(e) => {
          e.preventDefault()
          submit("ask", question)
        }}
      >
        <textarea
          rows={parent ? 2 : 3}
          aria-label={parent ? "追问" : "研究问题"}
          value={question}
          maxLength={1400}
          onChange={(e) => {
            setQuestion(e.target.value)
            draft?.[1]({ question: e.target.value, symbols })
          }}
          placeholder={parent ? "继续追问这次研究…" : "例如，哪项资产偏离目标最多？账户之间有哪些资金限制？"}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              if (!busy) e.currentTarget.form?.requestSubmit()
            }
          }}
        />
        {!experiment && !etf && !stock && (
          <Selector
            value={symbols}
            change={(next) => {
              setSymbols(next)
              draft?.[1]({ question, symbols: next })
            }}
          />
        )}
        <div className="row spread">
          {stock ? (
            <small>只读取所选 {symbols.length} 只股票和同行的最新本机公开资料。</small>
          ) : etf ? (
            <small>读取当时已选 {symbols.length} 只 ETF 的最新本机资料，不联网、不下单。</small>
          ) : experiment ? (
            <small>仅用本次回测 · 可追问建仓偏差、持有对照、滑点或持仓重叠</small>
          ) : (
            <label className="check">
              <input type="checkbox" checked={online} onChange={(e) => setOnline(e.target.checked)} />
              <Globe2 />
              允许本次查公开数据
            </label>
          )}
          <Button
            type="submit"
            tone="solid"
            busy={busy}
            aria-keyshortcuts="Meta+Enter Control+Enter"
            title="按 ⌘ 或 Ctrl 加回车提交研究"
          >
            <ArrowUp />
            {parent ? "追问" : "开始研究"}
          </Button>
        </div>
      </form>
      {online && (
        <small>
          向公开行情或资料源查询所选代码，未指定时使用持仓范围。账户名称、数量、余额、问题和笔记保留在本机。
        </small>
      )}
      <ErrorLine error={error} />
      {!parent && symbols.length > 0 && (
        <Button
          tone="soft"
          disabled={busy}
          onClick={() => submit("research", "核对 " + symbols.join("、") + " 的行情与披露资料")}
        >
          研究所选标的
        </Button>
      )}
      <p className="small model-name">
        <ShieldCheck />
        {data.status.model
          ? data.status.model + " · 在本机推理"
          : "本地规则模式 · 仅汇总工具结果，无模型解读"}
      </p>
    </div>
  )
}
