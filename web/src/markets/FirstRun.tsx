import { useState } from "react"
import {
  ArrowRight,
  CalendarDays,
  ChartCandlestick,
  ChevronRight,
  CloudDownload,
  HardDrive,
  Layers,
  Search,
  SlidersHorizontal,
  Wallet,
} from "lucide-react"
import { BudgetEditor } from "../allocation/BudgetEditor"
import type { Example } from "../allocation/cadenceData"
import { AllocationRing } from "../charts/AllocationRing"
import { color, money } from "../core/format"
import { initial, label } from "../lab/model"
import type { Kind } from "../screen/model"
import { Button, useDesk } from "../ui"
import "./start.css"

export interface BrowseProps {
  available: Record<Kind, boolean>
  browse: (kind: Kind | "all") => void
}
interface StartProps extends BrowseProps {
  symbols: string[]
  load: (symbols: string[]) => void
  search: () => void
  disabled: boolean
}

const schedules = { monthly: "每月调仓", quarterly: "每季度调仓", hold: "买入持有" }

// No synthetic prices, holdings or performance on first launch. The same
// allocation can be sent to the strategy editor or compared in the simulator.
function StarterBudget({ symbols, load, disabled }: Pick<StartProps, "symbols" | "load" | "disabled">) {
  const { data, navigate, open, compareFrequencies } = useDesk()
  const [config, set] = useState<Example>({
    capital: 100000,
    frequency: "monthly",
    weights: [25, 25, 25, 25],
  })
  const [focus, setFocus] = useState<string | null>(null)
  const [editing, edit] = useState(false)
  const { capital, frequency, weights } = config
  const assets = symbols.map((symbol, i) => ({
    symbol,
    key: symbol,
    name: label(symbol).replace(/ ETF$/, ""),
    label: label(symbol),
    target_pct: weights[i],
    tint: color(i),
  }))
  const active = assets.filter((asset) => asset.target_pct > 0)
  const highlight = active.find((a) => a.symbol === focus)
  function transfer() {
    const study = initial(data.today, false, frequency === "hold" ? "hold" : "rebalance")
    const rule = study.parts[0]
    rule.frequency = frequency === "quarterly" ? "quarterly" : "monthly"
    rule.targets = active.map(({ symbol, target_pct }) => ({ symbol, weight: target_pct }))
    rule.name = "自选资产配置"
    navigate("策略工作台")
    open({
      name: "revisit",
      fromMarket: true,
      experiment: { study: { ...study, name: rule.name, capital, benchmark: null }, fingerprints: {} },
    })
  }
  const adjust = () => {
    setFocus(null)
    edit(true)
  }
  return (
    <section className="starter-budget" aria-label="配置试算">
      <header>
        <div>
          <h3>试配一笔资金</h3>
          <small>ETF 示例 · 不写入账户</small>
        </div>
        <Button tone="link" onClick={adjust}>
          <SlidersHorizontal />
          调整配置
        </Button>
      </header>
      <div className="starter-distribution">
        <AllocationRing items={active} focus={focus} setFocus={setFocus} choose={adjust}>
          <small>{highlight?.name ?? "模拟本金"}</small>
          <b>{highlight ? highlight.target_pct + "%" : money(capital, "CNY", 0)}</b>
        </AllocationRing>
        <div className="starter-assets">
          {active.map(({ symbol, name, target_pct, tint }) => (
            <button
              key={symbol}
              type="button"
              onClick={adjust}
              title={"调整" + name + "的配置"}
              data-highlighted={focus === symbol || undefined}
              onFocus={() => setFocus(symbol)}
              onBlur={() => setFocus(null)}
              onMouseEnter={() => setFocus(symbol)}
              onMouseLeave={() => setFocus(null)}
            >
              <span className="sr-only">调整配置</span>
              <i style={{ background: tint }} />
              <span>
                {name}
                <small>{symbol}</small>
              </span>
              <span>{target_pct}%</span>
              <strong>
                {money((capital * target_pct) / 100, "CNY", (capital * target_pct) % 100 ? 2 : 0)}
              </strong>
            </button>
          ))}
        </div>
      </div>
      <div className="starter-schedule">
        <label>
          交易规则
          <select
            aria-label="模拟调仓周期"
            value={frequency}
            onChange={(e) => set({ ...config, frequency: e.target.value as Example["frequency"] })}
          >
            {Object.entries(schedules).map(([key, name]) => (
              <option key={key} value={key}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <Button
          tone="link"
          onClick={() => compareFrequencies(config)}
          title="优先使用本机历史，不足时显示离线练习"
        >
          对比调仓方式
        </Button>
      </div>
      <p>按目标比例分配。回测按整手成交，扣除费用后，余款保留为现金。</p>
      <footer>
        <Button disabled={disabled} onClick={() => load(active.map((a) => a.symbol))}>
          <CloudDownload />
          联网查看 {active.length} 只行情
        </Button>
        <Button tone="solid" onClick={transfer}>
          带入策略工作台
          <ArrowRight />
        </Button>
      </footer>
      {editing && (
        <BudgetEditor
          config={config}
          assets={assets}
          apply={(budget) => {
            set({ ...config, ...budget })
            edit(false)
          }}
          cancel={() => edit(false)}
          busy={false}
          error=""
          submitText="应用配置"
        />
      )}
    </section>
  )
}

export function FirstRun({ load, symbols, browse, search, disabled, available }: StartProps) {
  const { data, navigate, open } = useDesk()
  const hasAccount = !!data.portfolio.accounts.length
  return (
    <section className="market-start" aria-labelledby="market-setup-title">
      <div className="start-guide">
        <div className="start-local">
          <HardDrive aria-hidden="true" />
          本机工作台
        </div>
        <h2 id="market-setup-title">从行情开始</h2>
        <p>选择关注的市场，按需获取名单和报价。回测时只需补齐所选标的的历史数据。</p>
        <div className="m-options">
          <button type="button" disabled={disabled} onClick={() => browse("etf")}>
            <Layers aria-hidden="true" />
            <span>
              <b>{available.etf ? "打开 ETF 筛选" : "同步沪深 ETF"}</b>
              <small>按跟踪指数、成交额和费用挑选同类基金</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled} onClick={() => browse("stock")}>
            <ChartCandlestick aria-hidden="true" />
            <span>
              <b>{available.stock ? "打开股票筛选" : "同步沪深北股票"}</b>
              <small>查看行业和价格，按需补充财务数据</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled} onClick={search}>
            <Search aria-hidden="true" />
            <span>
              <b>查找一只 ETF</b>
              <small>输入名称或代码，获取单只基金的详细资料</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
        {(!available.etf || !available.stock) && (
          <Button
            tone="link"
            className="start-full"
            onClick={() => browse("all")}
            disabled={disabled}
            title="联网获取股票、ETF 和基础财务资料，不含回测历史库"
          >
            <CloudDownload />
            联网同步全市场
          </Button>
        )}
        <div className="start-actions">
          <Button
            tone="link"
            onClick={() => {
              navigate("账户持仓")
              if (!hasAccount) open({ name: "newAccount" })
            }}
          >
            <Wallet aria-hidden="true" />
            {hasAccount ? "查看账户持仓" : "添加第一个账户"}
          </Button>
          <Button tone="link" onClick={() => navigate("月度调仓")}>
            <CalendarDays aria-hidden="true" />
            {data.strategies.length ? "查看月度计划" : "制定月度计划"}
          </Button>
        </div>
      </div>
      <StarterBudget symbols={symbols} load={load} disabled={disabled} />
    </section>
  )
}
