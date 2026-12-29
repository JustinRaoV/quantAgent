import { ArrowRight } from "lucide-react"
import { fmt, money, pct } from "../core/format"
import { Button } from "../ui"
import { anchor, diff, gain, label, yuan, type Recorded, type StudyReport } from "./model"
import "./brief.css"

export const hasBrief = (report: StudyReport) =>
  report.original && report.protocol === "c51f7263efe121a7902cadb8b0e19d48a8fdf198b9027a0f0bcc82c0438e7714"

export function Brief({
  data,
  go,
  detail,
}: {
  data: Recorded
  go: (key: string) => void
  detail: (tab: "风险收益" | "调仓周期" | "选股检验" | "起投与成交") => void
}) {
  const { report } = data
  const { rows, tests } = report
  const a = rows[anchor],
    b = rows.band3,
    h = rows.hold
  const erc = rows["erc.monthly"],
    aw = rows["weather.monthly"]
  const s = rows["stock25.monthly"],
    m = rows["index25.monthly"]
  const extra = report.sensitivities!
  const delta = extra.rows.band3.starts
    .map((x, j) => x.return_pct - extra.rows[anchor].starts[j].return_pct)
    .sort((a, b) => a - b)
  const assets = (symbol: string) => a.full.risk.rows.find((x) => x.symbol === symbol)!
  const dd = assets("513100.SH"),
    gold = assets("518880.SH")
  const bond = erc.full.risk.rows.find((x) => x.symbol === "511010.SH")!
  const first = extra.opening["0.1"].find((x) => x.symbol === "512890.SH")!
  const origins = extra.rows[anchor].first_year
  const low = origins?.reduce((a, b) => (a.lowest < b.lowest ? a : b))
  const refit = report.diagnostics["refit_stock25.monthly_late"]
  const examples = [
    anchor,
    "band3",
    "band5",
    "equal.quarterly",
    "equal.annual",
    "eq60.monthly",
    "eq70.monthly",
    "gold15.monthly",
    "gold35.monthly",
    "weather.monthly",
    "permanent.monthly",
    "split.monthly",
    "erc.monthly",
    "dual.monthly",
    "dual252.monthly",
    "stock25.monthly",
    "defensive",
    "satellite",
  ]
  return (
    <>
      <div className="of-lead">
        <h2>保留四等份月调作参照</h2>
        <p>
          {tests.contrasts} 组对照中，{tests.passed}{" "}
          组满足预设的全部收益提升条件。这个结果无法证明各方案等效。以下摘要采用固定口径，不随上方选择变化。
        </p>
      </div>
      <div className="of-shortcuts">
        <button onClick={() => go("band3")}>
          <span>
            少交易 · 单项偏离 3 点 <ArrowRight />
          </span>
          <b>节省 {money(a.full.trade_cost - b.full.trade_cost)}</b>
          <small>扣费后期末比月调少 {money(a.full.ending - b.full.ending)}</small>
        </button>
        <button onClick={() => go("weather.monthly")}>
          <span>
            降回撤 · 全天候本地版 <ArrowRight />
          </span>
          <b>最大回撤 {pct(aw.full.max_drawdown)}</b>
          <small>回撤期间损失 {money(Math.abs(aw.full.risk.decline))}</small>
        </button>
        <button onClick={() => go("stock25.monthly")}>
          <span>
            换成个股 · 25% 股票增强 <ArrowRight />
          </span>
          <b>后段落后 {fmt(a.late.return_pct - s.late.return_pct)} 点</b>
          <small>
            全程领先 {fmt(s.full.return_pct - a.full.return_pct)} 点，成本 {yuan(s.full.trade_cost)}
          </small>
        </button>
      </div>
      <div className="aa-scroll" role="region" aria-label="代表性模拟结果" tabIndex={0}>
        <table className="aa-table aa-list">
          <thead>
            <tr>
              <th>点击方案看曲线</th>
              <th>前段净收益</th>
              <th>后段净收益</th>
              <th>全程净收益</th>
              <th>年化收益</th>
              <th>最大回撤</th>
              <th>全程成本</th>
              <th>平均现金</th>
            </tr>
          </thead>
          <tbody>
            {examples.map((key) => {
              const v = rows[key],
                x = v.full
              return (
                <tr key={key} className={key === anchor ? "selected" : ""} onClick={() => go(key)}>
                  <th scope="row">
                    <button
                      onClick={(e) => {
                        e.stopPropagation()
                        go(key)
                      }}
                    >
                      {label(v)} <ArrowRight />
                    </button>
                  </th>
                  <td>{gain(v.early.return_pct)}</td>
                  <td>{gain(v.late.return_pct)}</td>
                  <td>
                    <b>{gain(x.return_pct)}</b>
                  </td>
                  <td>{gain(x.cagr)}</td>
                  <td>{pct(x.max_drawdown)}</td>
                  <td>{yuan(x.trade_cost)}</td>
                  <td>{pct(x.cash)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="aa-note">
        前段为 2021 年 1 月至 2023 年 11 月，后段为 2024 年 1 月至 2026 年 11 月，各自投入 10 万元。全程从
        2021 年 1 月连续持有，包含中间的 2023 年 12 月。后四列均为全程。
      </p>
      <div className="of-findings">
        <article>
          <h3>四等份的风险集中在哪里</h3>
          <p>
            纳指与黄金的平均持仓合计 {pct(dd.mean + gold.mean)}，却贡献了{" "}
            {pct((dd.risk ?? 0) + (gold.risk ?? 0))} 的组合方差，两项净盈亏合计 {money(dd.pnl + gold.pnl)}
            。保持其余目标不变，把纳指改成现金，全程净收益变为{" "}
            {gain(report.diagnostics.without_us.return_pct)}。只把黄金改成现金为{" "}
            {gain(report.diagnostics.without_gold.return_pct)}。
          </p>
          <p>
            最大回撤发生在 {a.full.peak} 至 {a.full.trough}，组合从高位减少{" "}
            {money(Math.abs(a.full.risk.decline))}，其中黄金亏损 {money(Math.abs(gold.peak_to_trough))}
            ，纳指亏损 {money(Math.abs(dd.peak_to_trough))}。
          </p>
          <p>
            把权益提高到 70% 会增加样本收益，也抬高波动和最差连续 12 个月的损失。黄金从 25% 降至 15%、国债增至
            35% 时，这段历史的回撤较小。它们改变了风险敞口。
          </p>
          <Button tone="link" onClick={() => detail("风险收益")}>
            按跌幅和成本筛选
            <ArrowRight />
          </Button>
        </article>
        <article>
          <h3>月调和偏离 3 点的差距有多大</h3>
          <p>
            每月检查，单项偏离目标至少 3 个百分点才交易，成交从 {a.full.trade_count} 笔降到{" "}
            {b.full.trade_count} 笔，省下 {money(a.full.trade_cost - b.full.trade_cost)}
            。计入成本后，3 点方案期末少 {money(a.full.ending - b.full.ending)}
            。费用翻倍后两者累计净收益分别为 {gain(a.full.stress.return_pct)} 和{" "}
            {gain(b.full.stress.return_pct)}。
          </p>
          <p>
            换用 12 个起投月后，偏差规则有 {delta.filter((x) => x > 0).length} 次领先，五年收益差中位数为{" "}
            {diff((delta[5] + delta[6]) / 2)} 个百分点。起投窗口高度重叠，不能据此推断胜率。
          </p>
          <Button tone="link" onClick={() => detail("调仓周期")}>
            看四种调仓周期
            <ArrowRight />
          </Button>
        </article>
        <article>
          <h3>防守型方案降低了哪些风险</h3>
          <p>
            全天候本地版的全程最大回撤为 {pct(aw.full.max_drawdown)}。无杠杆等风险贡献的最大回撤为{" "}
            {pct(erc.full.max_drawdown)}，但平均有 {pct(bond.mean)} 的钱在中国 5 年国债 ETF
            上，对未来利率环境敏感。两类方案都缺少海外通胀挂钩债。
          </p>
          <p>
            永久组合的股票腿从沪深 300 换成纳指和红利低波，全程净收益从{" "}
            {gain(rows["permanent.monthly"].full.return_pct)} 变成{" "}
            {gain(rows["split.monthly"].full.return_pct)}。长期国债采用境内 10
            年品种，现金不计息。这组结果只适用于上述本地代理。
          </p>
          <Button tone="link" onClick={() => go("erc.monthly")}>
            检查实际仓位
            <ArrowRight />
          </Button>
        </article>
        <article>
          <h3>长窗轮动对参数有多敏感</h3>
          <p>
            同一个候选池和两席正动量规则，回看 126 日和 252 日，后段累计净收益分别为{" "}
            {gain(rows["dual.monthly"].late.return_pct)} 和 {gain(rows["dual252.monthly"].late.return_pct)}
            。长窗在六个单独建仓年份中仅有 {rows["dual252.monthly"].reference?.wins} 次领先月调四等份。
          </p>
          <p>
            两种窗口的全程最大回撤为 {pct(rows["dual.monthly"].full.max_drawdown)} 与{" "}
            {pct(rows["dual252.monthly"].full.max_drawdown)}。事后选择收益更高的回看长度会夸大可期待的表现。
          </p>
          <Button tone="link" onClick={() => go("dual252.monthly")}>
            对照两个回看窗口
            <ArrowRight />
          </Button>
        </article>
        <article>
          <h3>选股能稳定替代红利低波吗</h3>
          <p>
            用 25% 主板五因子选股替代红利低波，净收益在前段比四等份高{" "}
            {fmt(s.early.return_pct - a.early.return_pct)} 个百分点，后段低{" "}
            {fmt(a.late.return_pct - s.late.return_pct)} 个百分点。后段也低于同预算沪深 300 替代方案{" "}
            {fmt(m.late.return_pct - s.late.return_pct)} 个百分点。
          </p>
          <p>
            选股方案全程成本 {yuan(s.full.trade_cost)}，平均个股仓位{" "}
            {pct(s.full.risk.rows.find((x) => x.symbol === "stock")?.mean)}
            。行业分类有历史缺档，公告日、整手和中性化口径均会影响选股结果。
          </p>
          {refit && (
            <p>
              如果每年按当时可用的历史数据重选并重估因子，后段为 {gain(refit.return_pct)}。这项额外检查不在
              130 项预设检验内，仍需独立验证。
            </p>
          )}
          <Button tone="link" onClick={() => detail("选股检验")}>
            看宽基替代与中性化对照
            <ArrowRight />
          </Button>
        </article>
        <article>
          <h3>为什么只买一次会落后</h3>
          <p>
            2021 年首笔红利低波预算 25,000 元，按前 20 日均量的 0.1% 计算，上限为 {first.volume_cap}{" "}
            份。按整手成交 {first.quantity} 份、金额 {money(first.value)}。只建仓策略此后不补单，平均现金达{" "}
            {pct(h.full.cash)}。
          </p>
          <p>
            把参与上限放宽到 5%，只建仓收益从 {gain(h.full.return_pct)} 变为{" "}
            {gain(extra.rows.hold.caps["5"].return_pct)}
            。实盘买卖深度未核实，两者的差异说明初始成交会影响对调仓频率的判断。
          </p>
          <Button tone="link" onClick={() => detail("起投与成交")}>
            查看首日委托
            <ArrowRight />
          </Button>
        </article>
        {low && origins && (
          <article>
            <h3>换个起点，10 万元会经历什么</h3>
            <p>
              从 2021 年初到 2025 年底，逐月重新投入本金。四等份月调有{" "}
              {origins.filter((x) => x.ending < 100000).length} 个起投月在满一年时仍低于本金，最低期末余额为{" "}
              {money(Math.min(...origins.map((x) => x.ending)))}。
            </p>
            <p>
              首年收盘最低的一次从 {low.start} 建仓，到 {low.low_date} 剩 {money(low.lowest)}。60
              个区间互相重叠，不能用来预测亏损概率。
            </p>
            <Button tone="link" onClick={() => detail("起投与成交")}>
              按起投月核对 <ArrowRight />
            </Button>
          </article>
        )}
        <article>
          <h3>两条策略同时跑，现金够用吗</h3>
          <p>
            将四等份季调与双动量月调按 8 万、2 万独立运行，累计净收益 {gain(rows.satellite.full.return_pct)}
            ，平均现金及应收 {pct(rows.satellite.full.cash)}。单独把 10 万元给四等份季调时，分别是{" "}
            {gain(rows["equal.quarterly"].full.return_pct)} 与 {pct(rows["equal.quarterly"].full.cash)}。
          </p>
          <p>
            子策略各自取整和支付最低佣金，不共享现金。小额策略可能买不起一手国债
            ETF。拆分预算后要重新计算实际持仓。
          </p>
          <Button tone="link" onClick={() => go("satellite")}>
            查看 8 万与 2 万的组合 <ArrowRight />
          </Button>
        </article>
      </div>
      <div className="of-next">
        <h3>下一次检验</h3>
        <p>
          保留四等份月调作参照。若重点是少交易，可事先锁定偏差 3
          点方案。若重点是压低回撤，可独立观察全天候本地版。固定 12
          个月只记录净收益、最大回撤、成交成本与空余现金，不按中途排名换参数。12
          个月只能提供新增证据，尚不足以覆盖完整市场周期。
        </p>
        <p>
          此页只含公开市场的历史模拟。要记录前瞻方案，请在本机工作台打开「资产配置 →
          前瞻观察」。未对真实账户执行任何交易。
        </p>
      </div>
    </>
  )
}
