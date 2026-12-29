import { useState, type ReactNode } from "react"
import { ArrowLeft, Download } from "lucide-react"
import { Topics } from "../../Topics"
import { Bonds } from "./Bonds"
import { Custom } from "./Custom"
import { Earlier } from "./Earlier"
import { Economy } from "./Economy"
import { Execution } from "./Execution"
import { Method } from "./Method"
import { Overview } from "./Overview"
import { Stress } from "./Stress"
import { choices, exportsFor, menu, type Page, type Report } from "./model"
import "./history.css"

const simplePages: Page[] = ["持有体验", "中债与美债", "经济周期", "更早历史", "基金实测", "方法与来源"]
const intro: Record<Page, string> = {
  持有体验: "人民币指数模拟  ·  每月再平衡  ·  含发布前回算",
  中债与美债: "控制到期期限，拆分债券回报与汇率影响",
  经济周期: "比较经济环境和历史冲击，宏观分组不用于调仓",
  更早历史: "分别检验早期人民币配置和美元环境，不拼入主样本",
  基金实测: "10 万元独立建仓  ·  真实历史行情  ·  模拟成交",
  稳健性: "换一个前提，检验结论是否改变",
  自选比例: "只读试算  ·  可编辑权重与区间  ·  不生成委托",
  方法与来源: "数据口径、边界与本地复核",
}

export function History({
  d,
  simple = false,
  back,
  initial = [],
  actions,
  review,
  topic,
  onChange,
}: {
  d: Report
  simple?: boolean
  back?: () => void
  initial?: string[]
  actions?: ReactNode
  review?: ReactNode
  topic?: Page
  onChange?: (topic: Page) => void
}) {
  const [local, tab] = useState<Page>("持有体验")
  const view = topic ?? local
  const valid = initial
    .map((id) => (id === "weather4" ? "weather" : id))
    .filter((k) => d.order.includes(k) && (!simple || choices.includes(k)))
  const [pair, setPair] = useState(() => [...new Set([...valid, "equal", "weather"])].slice(0, 2))
  const simplified = initial.includes("weather")
  const fallback = initial.length > 0 && new Set(valid).size !== 2
  const [notice, dismiss] = useState(() => simplified || fallback)
  const list = simple ? simplePages : menu
  const current = list.includes(view) ? view : "持有体验"
  const [active, visit] = useState<Page[]>([current])
  // Keep visited tabs mounted so editing weights survives topic switches.
  if (!active.includes(current)) visit([...active, current])
  const go = (k: Page) => {
    if (onChange) onChange(k)
    else tab(k)
    window.scrollTo(0, 0)
  }
  return (
    <div className="cy-work">
      <header className="cy-head">
        <div>
          {back && (
            <button className="cy-link" onClick={back} aria-label={simple ? "返回组合对比" : "返回资产配置"}>
              <ArrowLeft aria-hidden />
              <span>返回{simple ? "组合对比" : "资产配置"}</span>
            </button>
          )}
          <h1>长周期资产配置</h1>
          <p>{intro[current]}</p>
        </div>
        <div className="cy-inline">
          {actions}
          {!simple && (
            <button
              className="cy-export"
              aria-label="导出对照表"
              title="导出对照表"
              onClick={() => exportsFor(d)}
            >
              <Download aria-hidden />
              <span>导出对照表</span>
            </button>
          )}
        </div>
      </header>
      <Topics label="长周期研究" className="cy-nav" items={list} value={current} select={go} />
      {notice && current === "持有体验" && (
        <div className="cy-split cy-explainer">
          <p>
            {simplified && "商品 ETF 历史较短，简化全天候将这 7.5% 配入黄金。含商品版见「基金实测」。"}
            {fallback && "原方案中可长期复现的不同配比不足两项。这里补入四等份或简化全天候，统一按月比较。"}
          </p>
          <button className="cy-link" onClick={() => dismiss(false)}>
            知道了
          </button>
        </div>
      )}
      {active
        .filter((k) => list.includes(k))
        .map((k) => (
          <div className="cy-page" key={k} hidden={current !== k}>
            {k === "持有体验" && (
              <Overview
                d={d}
                a={pair[0]}
                b={pair[1]}
                change={(a, b) => setPair([a, b])}
                go={go}
                simple={simple}
              />
            )}
            {k === "中债与美债" && <Bonds d={d} />}
            {k === "经济周期" && <Economy d={d} />}
            {k === "更早历史" && <Earlier d={d} />}
            {k === "基金实测" && <Execution d={d} />}
            {k === "稳健性" && <Stress d={d} initial={pair[0]} />}
            {k === "自选比例" && <Custom d={d} initial={pair[0]} control={pair[1]} />}
            {k === "方法与来源" && <Method d={d} review={review} />}
          </div>
        ))}
      <footer>QuantAgent · 历史研究　{d.id.slice(0, 10)}　历史表现不代表未来收益</footer>
    </div>
  )
}
