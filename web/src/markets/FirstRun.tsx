import {
  ArrowRight,
  CalendarDays,
  ChartCandlestick,
  ChevronRight,
  HardDrive,
  PieChart,
  Search,
  Wallet,
} from "lucide-react"
import { Button, useDesk } from "../ui"
import { Practice } from "./Practice"
import "./start.css"

interface StartProps {
  load: () => void
  browse: () => void
  search: () => void
  disabled: boolean
  registered: boolean
}

export function FirstRun({ load, browse, search, disabled, registered }: StartProps) {
  const { data, navigate, open } = useDesk()
  const hasAccount = !!data.portfolio.accounts.length
  return (
    <section className="market-start" aria-labelledby="market-setup-title">
      <div className="start-guide">
        <div className="start-local">
          <HardDrive aria-hidden="true" />
          本机工作台
        </div>
        <h2 id="market-setup-title">建立本机行情库</h2>
        <p>选择需要的行情联网获取。日常记账和四类资产回测都无需下载全市场历史库。</p>
        <div className="m-options">
          <button type="button" disabled={disabled} onClick={load}>
            <PieChart aria-hidden="true" />
            <span>
              <b>先看四类资产</b>
              <small>纳指、黄金、人民币国债（511010）、红利低波</small>
            </span>
            <ArrowRight aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled} onClick={search}>
            <Search aria-hidden="true" />
            <span>
              <b>查找一只 ETF</b>
              <small>按名称或代码查找，选定后下载详细资料</small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled} onClick={browse}>
            <ChartCandlestick aria-hidden="true" />
            <span>
              <b>{registered ? "打开全市场筛选" : "联网同步全市场"}</b>
              <small>
                {registered
                  ? "比较同类 ETF，按估值与财务指标筛选股票"
                  : "建立股票和 ETF 筛选库，不含回测历史库"}
              </small>
            </span>
            <ChevronRight aria-hidden="true" />
          </button>
        </div>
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
      <Practice />
    </section>
  )
}
