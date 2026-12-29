import { ExternalLink } from "lucide-react"
import { Note, Panel, Table } from "./Elements"
import { type Report } from "./model"

const sources = [
  [
    "中证指数",
    "H20269 红利低波全收益，H00300 沪深 300 全收益，H00922 中证红利全收益。H11025 仅作现金敏感性参考。",
    "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/H30269factsheet.pdf",
  ],
  [
    "中国债券信息网",
    "中债国债总财富分期限指数。3–5 年和 5–7 年等权近似 5 年，不以净价或到期收益率代替含息回报。",
    "https://indices.chinabond.com.cn/cbweb-mn/indices/single_index_query?locale=zh_CN",
  ],
  [
    "上证国债",
    "境内接续使用 H00140 全价和 H11077。与中债财富指数的成份、付息处理和估值存在差异。",
    "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/indices/detail/files/zh_CN/H00140factsheet.pdf",
  ],
  [
    "上证 180",
    "H00010 含股息，2002-06-28 起，用于延伸对照。",
    "https://www.sse.com.cn/market/sseindex/diclosure/c/c_20150911_3984856.shtml",
  ],
  [
    "中债国债利率",
    "起始利率补充分析按 5 年、10 年国债曲线月末值，与美国 DGS5、DGS10 配对。",
    "https://yield.chinabond.com.cn/cbweb-czb-web/czb/moreInfo?locale=cn_ZH&nameType=1",
  ],
  [
    "纳斯达克与 FRED",
    "NASDAQXNDX 含股息。早期价格对照用 NASDAQ100。",
    "https://fred.stlouisfed.org/series/NASDAQXNDX",
  ],
  [
    "FRED 汇率",
    "DEXCHUS 为每美元对应的人民币数。期末美元资产和汇率各取最后可用观察。",
    "https://fred.stlouisfed.org/series/DEXCHUS",
  ],
  [
    "iShares 美债",
    "IEF 的历史基准为 7–10 年主对照，另有 SHY、IEI、TLT。展示名称可能随历史基准变更，另用基金回报核验。",
    "https://www.ishares.com/us/products/239456/ishares-7-10-year-treasury-bond-etf",
  ],
  [
    "iShares 黄金",
    "IAU 历史业绩基准折成人民币，GSG 的 S&P GSCI 总回报作为补充商品配比。",
    "https://www.ishares.com/us/products/239561/ishares-gold-trust-fund",
  ],
  [
    "上海黄金交易所",
    "2008 年 8 月至 2023 年 12 月以月末原始日报核查 Au99.99，此后使用交易所日线。",
    "https://www.sge.com.cn/sjzx/mrhqsj",
  ],
  [
    "国家统计局",
    "取分季实际 GDP 同比，多份已公布表按可用年份衔接，未按历史当时版本重建。",
    "https://www.stats.gov.cn/sj/zxfb/202302/t20230203_1898897.html",
  ],
  [
    "BIS 中国 CPI",
    "月度居民消费价格水平，用于实际购买力和季度通胀。",
    "https://data.bis.org/topics/CPI/BIS%2CWS_LONG_CPI%2C1.0/M.CN.628",
  ],
  [
    "美国经济周期",
    "GDPC1、CPIAUCNS、DGS10 与 USREC。经济阶段归类为事后描述。",
    "https://www.nber.org/research/business-cycle-dating",
  ],
  [
    "纽约大学年度对照",
    "Aswath Damodaran 的年度表。标普 500 含股息、10 年美债、短票和黄金，用于独立的美元压力检验。",
    "https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datafile/histretSP.html",
  ],
  [
    "早期美国股市",
    "市场超额收益加无风险收益，按月换算。票据用同表 RF。",
    "https://mba.tuck.dartmouth.edu/pages/Faculty/ken.french/Data_Library/f-f_factors.html",
  ],
  [
    "美债估算",
    "深历史用 DGS5、DGS10 美债平价收益率，按半年付息的债券估算一个月的持有回报。",
    "https://home.treasury.gov/policy-issues/financing-the-government/interest-rate-statistics/treasury-yield-curve-methodology",
  ],
  [
    "黄金历史代理",
    "1968 年至 1979 年采用 LazyPortfolioETF 回溯序列，早于 GLD 上市，来源透明度弱于主样本。",
    "https://www.lazyportfolioetf.com/data-sources/",
  ],
  [
    "黄金月末现货",
    "1980 年起采用 StatMuse 的 XAU 月末价格，日度交叉检验另取 2005–2013 年现货日线。",
    "https://www.statmuse.com/money/ask/gold-price-monthly-from-1979-to-2026",
  ],
]
export function Method({ d }: { d: Report }) {
  return (
    <>
      <Panel
        title="怎么读这份研究"
        sub={
          "公开数据截至 2026-11 · " +
          d.sourceDate +
          " 取数 · " +
          d.sourceCount +
          " 份来源文件与独立封存的九只基金行情"
        }
      >
        <div className="cy-grid2">
          <div>
            <h3>主样本从 2006 年 1 月开始</h3>
            <p>
              红利低波基日为 2005 年 12 月 30 日，2013 年 12 月 19
              日发布。发布前结果含回算。统一取各市场月末水平，用上一期目标持有下一个月，不跨缺月填值。
            </p>
          </div>
          <div>
            <h3>模拟口径与实际持仓分开</h3>
            <p>
              指数比较按月恢复目标权重，税费前、无杠杆、允许碎份，现金按零利息。不同市场收盘不同步。实际购买力按中国
              CPI 折回起点，未计个人支出或现金流。
            </p>
          </div>
          <div>
            <h3>策略名称对应明确的规则</h3>
            <p>
              简化全天候为股 30%、债 55%、黄金 15%。永久组合以 7–10
              年国债代替传统长债，双市场版拆分股票仓位。两者均为这里的简化实现。
            </p>
          </div>
          <div>
            <h3>没有独立的未来样本</h3>
            <p>
              近年回测已看过。研究先固定对照和区间，随后计算。较早时期、发布后区间和滚动窗口用于检验脆弱性，无法消除事后选资产和多次研究的偏差。
            </p>
          </div>
        </div>
      </Panel>
      <Panel title="来源与校验" sub="研究可离线打开。只有主动点击来源才会访问外部网站。">
        <Table label="原始来源" head={["来源", "使用范围"]}>
          {sources.map(([label, description, url]) => (
            <tr key={label}>
              <th scope="row">
                <a target="_blank" rel="noreferrer noopener" href={url}>
                  {label}
                  <ExternalLink aria-hidden />
                </a>
              </th>
              <td className="cy-long">{description}</td>
            </tr>
          ))}
        </Table>
        <Note>
          上证综指早期价格使用腾讯月线，与中证可取区间逐月核对。ETF 接续用本机逐日历史库。2015
          年以前补腾讯不复权行情及天天基金分红拆分，并用单位净值交叉核对。
        </Note>
      </Panel>
      <Panel title="本机复核">
        <p>
          在 QuantAgent 目录执行 <code>./start verify-cycles</code>
          ，将从已封存的公开资料与本机行情重新计算，核对版本与结果。首次建库可用{" "}
          <code>./start study-cycles --download</code>。
        </p>
        <div className="cy-fingerprints">
          {[
            ["研究结果", d.id],
            ["冻结规则", d.protocol],
            ["来源清单", d.sources],
            ["九只基金行情", d.market],
            ["原始行情库", d.priceArchive],
          ].map(([k, v]) => (
            <p key={k}>
              {k}
              <code>{v}</code>
            </p>
          ))}
        </div>
      </Panel>
    </>
  )
}
