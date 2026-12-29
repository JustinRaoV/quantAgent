import { Database, ExternalLink } from "lucide-react"
import { Button } from "../ui"
import { fmt, time } from "../core/format"
import { controls, type Edition } from "../equity/model"
import { label, phases, range, stageKeys, type Report } from "./model"

export function Method({ r, edition, sync }: { r: Report; edition: Edition; sync: () => void }) {
  const d = r.design
  const aged = r.periods.filter((p) => p.age > 365 && p.phase !== "gap")
  const max = Math.max(...r.periods.map((p) => p.age))
  const peak = Math.max(...r.periods.map((p) => p.unknown_industry / Math.max(1, p.pool)))
  const noFill = r.periods.filter((p) => p.blocked === p.pool && p.pool)
  return (
    <div className="os-method">
      <section className="os-box">
        <div className="os-flex">
          <h2>数据与验证边界</h2>
          <Button tone="link" onClick={sync}>
            <Database />
            本机历史库
          </Button>
        </div>
        <div className="os-timeband">
          {stageKeys.map((k) => {
            const v = r.phases[k]
            return (
              <div key={k}>
                <span>{phases[k]}</span>
                <b>{v ? range(v.from_day, v.through) : "未查看"}</b>
                <small>{v ? v.months + " 个月" : "结果仍隐藏"}</small>
              </div>
            )
          })}
        </div>
        <p>
          每次切分前排除一个完整月。一次确定方向、入选和权重。两个评估阶段各从现金开始，独立承担建仓成本。逐年验证单独重估。历史已存在且可能被查看过，属于历史样本外模拟。
        </p>
        <h3>使用的股票池</h3>
        <p>
          {d.boards.join("、")}，剔除 ST、上市不足 253 个交易日或近 20 日均成交额低于 {fmt(d.min_amount, 0)}{" "}
          万元的股票。逐日重建在市范围，本机历史股票 {fmt(edition.stocks, 0)} 只，含 {edition.delisted}{" "}
          只退市。缺少合格观测时不补今天的数据。
        </p>
        <p>
          上一交易日收盘计算信号。财报按当时可见的公告版本，
          {d.require_calendar ? "须有披露日历复核。" : "披露日历缺失时用上游公告日期。"}
          部分每股指标、股本和利润为历史资料还原，可能存在精度及修订误差。最新报告期距信号日最多 240 天。
        </p>
        <h3>比较口径</h3>
        <p>
          原始排名和{controls[d.control]}各做一次完整检验。调整前用 3 倍标度化 MAD 缩尾，离散因子必要时按 2.5%
          尾部分位处理。按选择控制行业和总市值对数，使用标准化回归残差的秩。行业不足 5
          个有效样本或暴露缺失时跳过。总市值不对自身做中性化。
        </p>
        <p>
          Rank IC 是方向化得分与下月开盘至月末毛收益的秩相关。每月要求至少 100
          只，有并列取平均秩，收益无差异时不计
          IC。先定排名，未能按开盘条件买入的按现金计，缺收益单列。分组按分数分位切分，遇到并列或缺值，组内数量可能不同。
        </p>
        {noFill.map((v) => (
          <p className="os-warn" key={v.entry}>
            {v.entry} 当日 {fmt(v.pool, 0)} 只均未满足开盘买入条件，不产生有效 IC。组合原持仓仍参与估值。
          </p>
        ))}
        <p>
          对整月截面共同做 8,192 次循环分块重采样，块长 3 个月。显示分位数 95%
          区间及居中双侧检验。各阶段、股票池和处理方式分别对全部 60 项做 BH 与 BY 校正，门槛为
          10%。不涵盖反复调整参数、跨池选优或事后新增实验。
        </p>
        <h3>入选与交易</h3>
        <p>
          候选 {d.candidates.length || r.fields.length} 项，训练至少 36 个有效月且占比 ≥ 80%，覆盖 ≥{" "}
          {d.coverage}%，均值 IC ≥ {d.min_ic}，高减低为正。每年至少 6 个有效月才评估年度，正向年份占比 ≥
          60%。按月均 IC 除以月 IC 样本标准差排序，按绝对相关 {d.correlation} 去重，每类最多 2 项，共取{" "}
          {d.factor_count} 项。
        </p>
        <p>
          固定对照取 {d.reference.map((f) => label(f.field) + (f.direction === "low" ? "↓" : "↑")).join("、")}
          。按前收筛去单笔预算买不起一手的股票。目标 {d.stock_count} 只，排名缓冲 {d.buffer}，同行业
          {d.max_per_industry ? "最多 " + d.max_per_industry + " 只" : "不限只数"}。单边佣金 {d.fee_bps}{" "}
          基点，最低 {d.min_fee} 元，滑点 {d.slippage_bps} 基点。开盘买入上限相对参考价 +2%，参与率上限
          0.1%。考虑交易单位、涨跌停、停牌、税费、分红和退市。成交顺序与排队是日线近似。
        </p>
        <p>
          ETF 是今天选定的历史对照，存在事后选择偏差。511010 是国内国债，无法代表美债敞口。沪深 300
          对照为同交易规则下的 510300。从未连接本机交易权限，研究不会向账户发送委托。
        </p>
      </section>
      <section className="os-box">
        <h2>行业版本与可追溯性</h2>
        <p>
          从证监会和中国上市公司协会的公开清单按公告日向前匹配，按行业大类划分，信号当天公告不使用。未知公司不回填。过期超过三年的公告停止使用。
        </p>
        {aged.length > 0 && (
          <p className="os-warn">
            2021 年三季度至 2023 年上半年之间有缺档。当前可见阶段有 {aged.length}{" "}
            个非隔离月的行业公告已超过一年，最长 {max} 天，单月未知行业最多 {fmt(peak * 100, 1)}
            %。可在因子详情查看排除旧版月份的 IC。
          </p>
        )}
        <details>
          <summary>核对 {r.sources.length} 份历史公告</summary>
          <div className="os-scroll" role="region" tabIndex={0} aria-label="行业版本来源">
            <table className="os-grid">
              <thead>
                <tr>
                  <th>行业版本</th>
                  <th>发布日</th>
                  <th>成员数</th>
                  <th>文件摘要</th>
                </tr>
              </thead>
              <tbody>
                {[...r.sources].reverse().map((a) => (
                  <tr key={a.issued}>
                    <th>
                      <a href={a.page} target="_blank" rel="noreferrer">
                        {a.quarter} <ExternalLink />
                      </a>
                    </th>
                    <td>{a.issued}</td>
                    <td>{a.members}</td>
                    <td>
                      <a title={a.sha} target="_blank" href={a.url} rel="noreferrer">
                        {a.sha.slice(0, 10)}
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        <h3>本机复算</h3>
        <p>
          {r.protocol} · {r.version} · {time(r.as_of)}
        </p>
        <dl>
          {[
            ["实验编号", r.id],
            ["训练与权重", r.frozen],
            ["行情与财报", r.fingerprint],
            ["行业清单", r.industry_sha],
          ].map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <h3>方法参考</h3>
        <p>
          <a
            href="https://github.com/JoinQuant/jqfactor_analyzer/blob/master/jqfactor_analyzer/preprocess.py"
            target="_blank"
            rel="noreferrer"
          >
            聚宽预处理
          </a>{" "}
          ·{" "}
          <a
            href="https://rqopen.ricequant.com/doc/rqfactor/api/factor-test"
            target="_blank"
            rel="noreferrer"
          >
            米筐因子检验
          </a>{" "}
          ·{" "}
          <a href="https://rqopen.ricequant.com/doc/rqoptimize/doc/example" target="_blank" rel="noreferrer">
            米筐组合约束
          </a>{" "}
          ·{" "}
          <a href="https://www.nber.org/papers/w20592" target="_blank" rel="noreferrer">
            因子多重检验
          </a>
        </p>
      </section>
    </div>
  )
}
