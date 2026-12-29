import { WalkForward } from "./WalkForward"
import { ArrowUpRight } from "lucide-react"
import { fmt, pct } from "../core/format"
import { Button, Modal } from "../ui"
import { diff, gain, label, yuan, type Recorded, type Span } from "./model"

export function Evidence({
  data,
  id,
  other,
  span,
  explain,
}: {
  data: Recorded
  id: string
  other: string
  span: Span
  explain: () => void
}) {
  const { report } = data
  const row = report.rows[id],
    base = report.rows[other],
    s = row[span]
  const reverse = [base.reference, base.matched].find((x) => x?.control === id)
  const tests = [reverse, row.reference, row.matched].filter((x) => x != null)
  const planned = tests.some((t) => t.control === other || t.candidate === other)
  const wins = row.years.filter((x, i) => x.return_pct > base.years[i].return_pct).length
  const mark = report.observation?.marks[id]
  return (
    <>
      <div className="aa-filters">
        <div>
          <h3>跨时期复核</h3>
          <small>
            {label(row)} 与 {label(base)}。前后两段各投 10 万元，全程包含 2023 年 12 月。
          </small>
        </div>
        <Button tone="link" onClick={explain}>
          研究口径 <ArrowUpRight />
        </Button>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="前段和后段">
        <table className="aa-table">
          <thead>
            <tr>
              <th>独立区间</th>
              <th>主方案收益</th>
              <th>对照收益</th>
              <th>收益差（点）</th>
              <th>主方案回撤</th>
              <th>对照回撤</th>
              <th>双倍成本收益差（点）</th>
              <th>主方案最差连续 12 个月</th>
            </tr>
          </thead>
          <tbody>
            {(["early", "late", "full"] as const).map((k) => {
              const v = row[k]
              return (
                <tr key={k} className={span === k ? "selected" : ""}>
                  <th>
                    {v.start.slice(0, 7)} 至 {v.end.slice(0, 7)}
                  </th>
                  <td>{gain(v.return_pct)}</td>
                  <td>{gain(base[k].return_pct)}</td>
                  <td>{diff(v.return_pct - base[k].return_pct)}</td>
                  <td>{pct(v.max_drawdown)}</td>
                  <td>{pct(base[k].max_drawdown)}</td>
                  <td>{diff(v.stress.return_pct - base[k].stress.return_pct)}</td>
                  <td>{gain(v.rolling[12]?.minimum ?? null)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <div className="aa-filters">
        <div>
          <h3>每年重新投入 10 万元</h3>
          <small>各年独立计算，2026 年只含前 11 个月。不能把各年收益直接相乘。</small>
        </div>
        <b>
          主方案收益领先 {wins} / {row.years.length} 年
        </b>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="独立年份">
        <table className="aa-table">
          <thead>
            <tr>
              <th>起点敏感性</th>
              {row.years.map((x) => (
                <th key={x.year}>{x.year}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            <tr>
              <th>{label(row)}</th>
              {row.years.map((v) => (
                <td key={v.year}>{gain(v.return_pct)}</td>
              ))}
            </tr>
            <tr>
              <th>{label(base)}</th>
              {base.years.map((v) => (
                <td key={v.year}>{gain(v.return_pct)}</td>
              ))}
            </tr>
            <tr>
              <th>收益差（点）</th>
              {row.years.map((v, i) => (
                <td key={v.year}>{diff(v.return_pct - base.years[i].return_pct)}</td>
              ))}
            </tr>
            <tr>
              <th>主方案最大回撤</th>
              {row.years.map((v) => (
                <td key={v.year}>{pct(v.max_drawdown)}</td>
              ))}
            </tr>
            <tr>
              <th>对照最大回撤</th>
              {base.years.map((v) => (
                <td key={v.year}>{pct(v.max_drawdown)}</td>
              ))}
            </tr>
          </tbody>
        </table>
      </div>
      <div className="aa-breakdown">
        {(["12", "24"] as const).map((n) => {
          const v = s.rolling[n]
          return (
            v && (
              <div key={n}>
                <h3>滚动 {n} 个月</h3>
                <p>
                  正收益窗口
                  <b>
                    {v.positive} / {v.count}
                  </b>
                </p>
                <p>
                  中位收益<b>{gain(v.median)}</b>
                </p>
                <p>
                  最低收益<b>{gain(v.minimum)}</b>
                </p>
                <small>
                  最低区间 {v.start} 至 {v.end}
                </small>
              </div>
            )
          )
        })}
        <div>
          <h3>交易与成本</h3>
          <p>
            实际成交<b>{s.trade_count} 笔</b>
          </p>
          <p>
            年化双边换手<b>{fmt(s.turnover)} 倍</b>
          </p>
          <p>
            模拟成本<b>{yuan(s.trade_cost)}</b>
          </p>
          <p>
            最差月 · {s.worst_date}
            <b>{gain(s.worst)}</b>
          </p>
        </div>
      </div>
      <div className="aa-filters">
        <div>
          <h3>多重比较 · 后段 35 个月</h3>
          <small>
            共 {report.tests.contrasts} 组检验，{report.tests.passed} 组通过全部条件。
            {!planned
              ? "当前两条曲线的直接比较未预先指定，只展示历史差异。下表仅列预设检验。"
              : reverse
                ? "当前两条曲线顺序与预设相反。下表保留原来的检验方向。"
                : "下表按预设方向计算，含当前对照。"}
          </small>
        </div>
      </div>
      {tests.length > 0 && (
        <div className="aa-scroll" role="region" tabIndex={0} aria-label="配对检验区间">
          <table className="aa-table">
            <thead>
              <tr>
                <th>受检方案</th>
                <th>预设对照</th>
                <th>月均差（点）</th>
                <th>3 月区块 · 联合 95% 区间</th>
                <th>6 月区块 · 联合 95% 区间</th>
                <th>全部条件</th>
              </tr>
            </thead>
            <tbody>
              {tests.map((t) => (
                <tr
                  key={t.candidate + "/" + t.control}
                  className={t.control === other || t.candidate === other ? "selected" : ""}
                >
                  <th scope="row">{label(report.rows[t.candidate])}</th>
                  <td>{label(report.rows[t.control])}</td>
                  <td>{diff(t.monthly, 3)}</td>
                  {t.bands.map((b, j) => (
                    <td key={j}>{b ? diff(b.low, 3) + " 至 " + diff(b.high, 3) : "差值不变，无法估计"}</td>
                  ))}
                  <td>{t.consistent ? "通过" : "未通过"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="aa-note">
        月均差为受检方案减预设对照。区间跨零时不能确认相对优势。判据针对收益提升，不用于判断防守效果。历史样本曾经查看，滚动窗口彼此重叠。
      </p>
      <WalkForward report={report} />
      <div className="aa-filters">
        <div>
          <h3>额外检查</h3>
          <small>以下单独计算，不计入主实验的收益比较。</small>
        </div>
      </div>
      <div className="aa-scroll" role="region" tabIndex={0} aria-label="额外对照">
        <table className="aa-table">
          <thead>
            <tr>
              <th>检查内容</th>
              <th>起止月份</th>
              <th>累计收益</th>
              <th>最大回撤</th>
              <th>平均现金</th>
            </tr>
          </thead>
          <tbody>
            {[
              ["without_us", "四等份 · 纳指改现金"],
              ["without_gold", "四等份 · 黄金改现金"],
              ["ultra_weather.monthly", "全天候月调 · 改 30 年国债"],
              ["ultra_permanent.monthly", "永久组合月调 · 改 30 年国债"],
              ["earlier_index25.monthly", "以沪深 300 替代红利低波"],
              ["earlier_balanced.monthly", "股债 60/40 · 月调"],
              ["earlier_permanent.monthly", "境内永久组合 · 月调"],
            ].map(([k, name]) => {
              const v = report.diagnostics[k]
              return (
                v && (
                  <tr key={k}>
                    <th>{name}</th>
                    <td>
                      {v.start.slice(0, 7)} 至 {v.end.slice(0, 7)}
                    </td>
                    <td>{gain(v.return_pct)}</td>
                    <td>{pct(v.max_drawdown)}</td>
                    <td>{pct(v.cash)}</td>
                  </tr>
                )
              )
            })}
          </tbody>
        </table>
      </div>
      {report.observation_note && <p className="aa-note">{report.observation_note}</p>}
      {mark && report.observation && (
        <p className="aa-note">
          单独估值 · 2026 年 11 月底全程方案持仓保持不变，至 {report.observation.calendar.at(-1)} 含分红变化{" "}
          {gain(mark.return_pct)}。未执行 12 月调仓，不计入主实验。
        </p>
      )}
    </>
  )
}

export function Method({ data, close }: { data: Recorded; close: () => void }) {
  const { report } = data
  return (
    <Modal title="研究方法与来源" subtitle="人民币模拟账户 · 已扣交易成本" onDismiss={close} wide>
      <div className="aa-text">
        <h3>如何理解结果</h3>
        <p>
          研究前固定 27 类配置 × 4 种周期、3 个调仓变体和 4
          个独立资金组合。历史区间曾被查看，不能视为未知行情。以四等份月调为参照，保留所有结果，不按最高收益自动选参。
        </p>
        <h3>代表性与局限</h3>
        <p>
          513100 反映境内纳指 ETF 的人民币交易价格，包含汇率、时差与折溢价影响。518880 跟踪境内黄金，512890
          跟踪红利低波，511010 和 511260 分别为中国 5 年和 10 年国债。所有品种按当时可得的境内成交价模拟。手选
          ETF 仍有事后选样风险。
        </p>
        <p>
          全天候是无融资的本地近似，用有色、能源化工、豆粕期货 ETF
          补充黄金，未复制桥水仓位或通胀挂钩债。永久组合在长区间用 10 年国债和不计息现金。30
          年品种只检查后段。
        </p>
        <h3>信号和成交</h3>
        <p>
          决策只读取前一交易日收盘及之前的数据，信号含分红和份额变化。股票因子使用 2020 年 11
          月底前训练结果，隔离一个完整月份。按已公告财报、当时行业和规模处理，沪深主板选 10 只等权，排名缓冲
          10 名，同行业最多 3 只。历史财报修订和行业资料空档仍可能影响结果。
        </p>
        <p>
          开盘模拟，若先卖出则最早下一交易日再买。按整手、涨跌停、前 20 日均量的 0.1% 与买入价格上限 2%
          约束。佣金万二、每笔最低 5
          元、滑点万二，股票另计历史税费。未成交不追价，现金不计息，期末按市值计价，不假设清仓。开盘深度与实际券商费率会有差异。
        </p>
        <h3>测量与多重比较</h3>
        <p>
          按日估值。展示的年化收益按 365 天复合，年化波动与零利率夏普按 250
          个交易日换算。风险贡献按资产净回报与组合的协方差除以组合方差计算，单项可能为负。压力检查加倍佣金、最低收费、滑点，法定税费不变，整手变化可能改变后续持仓。
        </p>
        <p>
          对后段 35 个月收益差做 {fmt(report.tests.methods.resamples, 0)} 次同步循环区块重抽，联合校正{" "}
          {report.tests.contrasts} 组比较。3 月、6 月两种区块的双侧 95%
          同时区间下界均高于零，两段原成本和双倍成本差值都为正，且独立年份至少 4
          次领先才算通过。样本很短，未通过不代表等效。
        </p>
        <p className="aa-refs">
          <a
            href="https://www.bridgewater.com/research-and-insights/the-all-weather-story"
            target="_blank"
            rel="noreferrer"
          >
            全天候框架 ↗
          </a>
          <a
            href="https://portfoliocharts.com/portfolios/permanent-portfolio/"
            target="_blank"
            rel="noreferrer"
          >
            永久组合 ↗
          </a>
          <a
            href="https://www.alternativesoft.com/Manual%20Portfolio%20Construction%20-%20Risk%20parity%20portfolio%20Roncalli%202009.pdf"
            target="_blank"
            rel="noreferrer"
          >
            等风险贡献 ↗
          </a>
          <a href="https://www.nber.org/papers/w20592" target="_blank" rel="noreferrer">
            多重检验 ↗
          </a>
          <a
            href="https://www.sse.com.cn/disclosure/fund/announcement/c/new/2026-10-27/511010_20261027_RYVD.pdf"
            target="_blank"
            rel="noreferrer"
          >
            国债基金披露 ↗
          </a>
          <a
            href="https://mebfaber.com/2017/12/13/episode-86-quantitative-approach-tactical-asset-allocation/"
            target="_blank"
            rel="noreferrer"
          >
            趋势规则 ↗
          </a>
          <a href="https://www.sse.com.cn/assortment/fund/etf/question/" target="_blank" rel="noreferrer">
            交易单位 ↗
          </a>
        </p>
        <small>
          本地研究版本 {report.version}
          <br />
          规则 {report.protocol}
          <br />
          行情与财报 {report.fingerprint}
          <br />
          研究 {report.id}
        </small>
      </div>
    </Modal>
  )
}
