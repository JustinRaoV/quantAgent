import { useState } from "react"
import {
  BookMarked,
  ChartNoAxesCombined,
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
  RefreshCw,
  ShieldCheck,
  Trash2,
} from "lucide-react"
import { fmt } from "../core/format"
import { saveBlob } from "../core/http"
import { Button, ErrorLine, External, IconButton, Modal } from "../ui"
import { encode, saveCsv } from "../csv"
import { closingRows, policyNames } from "./model"
import {
  appendFixed,
  costLabels,
  handpicked,
  frequencies,
  left,
  name,
  presets,
  type Assets,
  type Catalog,
  type Edition,
  type Job,
  type Revisit,
  type Saved,
  type Snapshot,
  type Study,
} from "./model"

type Close = { close: () => void }
export const description = (s: Study) =>
  [
    s.selector ? s.selector.factors.length + " 因子 · 选 " + s.selector.count + " 只" : null,
    s.rule
      ? policyNames[s.rule.method] + " · " + s.fixed.length + " 只候选"
      : s.fixed.length
        ? s.fixed.length + " 只固定持仓"
        : null,
    frequencies[s.frequency],
  ]
    .filter(Boolean)
    .join(" · ")
export function Versions({
  catalog,
  financial,
  job,
  refresh,
  close,
  error,
}: {
  catalog: Catalog
  job: Job
  refresh: () => void
  financial: (allPeriods?: boolean) => void
  error: string
} & Close) {
  const m = catalog.summary
  return (
    <Modal title="回测数据与假设" onDismiss={close}>
      <div className="eq-modal-content">
        {m && (
          <>
            <div className="eq-edition">
              <ShieldCheck />
              <div>
                <b>
                  {m.edition.slice(0, 4)} 年 {m.edition.slice(4)} 月版 · 已校验
                </b>
                <small>
                  行情 {m.start} 至 {m.last} · 含预热期
                </small>
              </div>
            </div>
            <div className="eq-mini">
              <div>
                <small>沪深股票</small>
                <b>{fmt(m.stocks, 0)}</b>
              </div>
              <div>
                <small>退市股票</small>
                <b>{fmt(m.delisted, 0)}</b>
              </div>
              <div>
                <small>非货币 ETF</small>
                <b>{fmt(m.etfs, 0)}</b>
              </div>
              <div>
                <small>退市 ETF</small>
                <b>{fmt(m.retired_etfs ?? 0, 0)}</b>
              </div>
              <div>
                <small>交易日</small>
                <b>{fmt(m.days, 0)}</b>
              </div>
            </div>
          </>
        )}
        <div className="eq-between eq-wrap">
          <small>{job.phase ?? "米筐公开月包 · 个人本地研究"}</small>
          <Button onClick={refresh}>
            {!job.running && <RefreshCw />}
            {job.running ? "停止同步" : m ? "检查更新" : "同步历史库"}
          </Button>
        </div>
        {job.running && <progress max="100" value={job.progress ?? 0} aria-label="同步进度" />}
        {m && (
          <section className="fl-data">
            <div className="eq-between eq-wrap">
              <b>基本面与历史公告</b>
              <Button disabled={job.running} onClick={() => financial()}>
                <RefreshCw />
                {m.financial ? "更新历史财报" : "同步历史财报"}
              </Button>
            </div>
            {m.financial ? (
              <>
                <p>
                  {m.financial.first} 至 {m.financial.latest} · {m.financial.periods} 季<br />
                  {fmt(m.financial.reports, 0)} 组证券与报告期 · {fmt(m.financial.additional, 0)} 条追加版本 ·{" "}
                  {fmt(m.financial.shares, 0)} 条股本记录
                </p>
                <small>
                  已从披露日历核对 {fmt(m.financial.checked, 0)} / {fmt(m.financial.versions, 0)}{" "}
                  条版本的报告公告日。追加记录包括来源口径变化，不一定是正式更正。
                </small>
                <small>
                  覆盖至 {m.financial.through} · 本地采集 {m.financial.collected} · 指纹{" "}
                  {m.financial.fingerprint.slice(0, 12)}
                </small>
                <small>
                  常规更新复查近两年及新增报告期。如遇早年报表更正，可核对全部报告期。首次看到但无法确认更正日的数值从本机观测日之后使用。
                </small>
                <Button tone="link" disabled={job.running} onClick={() => financial(true)}>
                  核对全部报告期
                </Button>
                <div className="fl-sources">
                  {Object.entries(m.financial.sources).map(([k, url]) => (
                    <External key={k} href={url}>
                      {k}
                    </External>
                  ))}
                </div>
              </>
            ) : (
              <small>
                首次同步下载约 883 MB 历史快照及各季报表，需 1.8 GB
                临时空间。后续复查近两年披露。可停止并续传。
              </small>
            )}
            {m.financial_error && <ErrorLine error={m.financial_error} />}
            <small>
              实际公告和版本日期均须早于信号日。未匹配日历时用来源公告日，无法还原的原版不以更正值前填。供应商可能遗漏版本，历史数据未经逐项审计。
            </small>
          </section>
        )}
        {!!m?.uncovered_funds?.length && (
          <div className="eq-warn">
            发现 {m.uncovered_funds.length} 只待核实类别或上市区间的历史基金，未纳入回测。
            {m.uncovered_funds.join("、")}
          </div>
        )}
        {(job.error || error) && <ErrorLine error={job.error || error} />}
        <small>
          完整更新下载约 1 GB，需约 5 GB 临时空间。校验通过后再切换版本。仅联网取公开资料，不发送持仓。
        </small>
        <details className="eq-details" open>
          <summary>股票池与未来信息</summary>
          <p>
            仅支持沪深人民币股票与非货币
            ETF。按信号日重建股票上市区间、风险警示及成交状态。除息和送转从生效日起计入总回报，未使用当前财务快照、今日指数成分或未来复权价。板块、简称与代码以本次目录为基础，换码按生效日衔接。
          </p>
          <p>
            股票和非货币 ETF
            纳入了可核对的终止上市记录。手选固定标的与基准仍可能偏向幸存者，未来新增的基金退出记录也可能暂不完整。历史包是当前版本对过去的整理，无法排除供应商后续修订。参数选择仍有过拟合风险。
          </p>
        </details>
        <details className="eq-details">
          <summary>成交时点与现金约束</summary>
          <p>
            期初及自然周期首个交易日检查，上一交易日收盘确定权重。若有可提交卖单，先在下一个开盘尝试卖出，收盘后再按可用现金与最新收盘价确定买单，下一交易日尝试买入。没有卖单时可在第一个开盘建仓。
          </p>
          <p>
            按定量时已知的最近 20
            个交易日均量限制单笔数量，买入按限价预留现金。停牌、开盘涨停买入、跌停卖出、无有效价格边界和超限买单不撮合。未成交不递补、不追单。日线开盘为当日首笔成交近似，无法还原集合竞价的深度、排队和部分成交。
          </p>
          <p>
            对照 ETF
            首日开盘起算，除息日收盘再投资，不计费用。组合在支付日收盘收到分红，下一交易日起可用。年化使用 365
            个自然日，波动率按 250 个交易日，夏普无风险利率取零。
          </p>
        </details>
        <details className="eq-details">
          <summary>权益、费用与风险边界</summary>
          <p>
            股票卖出印花税从 2023-08-28 起按 0.05%，此前按 0.1%。双向过户费从 2022-04-29 起每笔 0.001%，此前
            0.002%。红利税按先进先出与自然月估算，卖出时按持期计 20%、10%
            或免税。送股中已核清红股的部分按每股面值 1
            元估税。未卖部分未预扣，特殊面值、送转税基及批次处理可能与券商有差异。
          </p>
          <p>
            配股不认购。折算按整份向下取整，调整当天撤单。已核实 {m?.checks.conversions ?? 0}{" "}
            个代码的合并或转换。等待期沿用原证券末价冻结，新份额可交易日收盘按公告比例转入，批次持有期按延续估算。固定目标随换股合并到新代码。其他股票终止上市按零回收模拟，不估计后续清算或转板。停牌估价不能视作可成交价格。
          </p>
          {m && (
            <p>
              已核清 {m.checks.fund_settlements ?? 0} 只 ETF 的 {m.checks.fund_payments ?? 0}{" "}
              笔清算分配。终止前停牌期间沿用末价，首笔款项发放日收盘注销原份额并转入现金。其余按发放日和原份额数分次计入。未核清清算金额或转换的
              ETF 若持有到终止日会中止回测。
            </p>
          )}
          {m && (
            <p>
              共核对 {fmt(m.checks.sessions, 0)} 条日线和 {m.renamed} 组换码。{m.checks.terminal_gaps}{" "}
              个股票停牌尾日及 {fmt(m.checks.fund_halt_days ?? 0, 0)} 个 ETF
              最后成交日至退市之间的无成交日沿用末价。{m.checks.uncertain}{" "}
              个证券交易日存在未清权益或参考价差异，触及持仓会中止回测，选股只过滤已出现在回看期内的异常。
            </p>
          )}
          {m && !!m.checks.placement_unchanged && (
            <p>
              按非关联小股东口径复核重整和特殊分配。{m.checks.placement_unchanged} 次持股不变，
              {m.checks.placement_allocated}{" "}
              次按公告比例计入整股。登记尾差可能与实际到账不同。下方可查待核公告。
            </p>
          )}
          {m && !!m.checks.sz_price_checks && (
            <p>
              深市 2015-07-17 和 2016-12-07 共复核 {fmt(m.checks.sz_price_checks, 0)}{" "}
              个收盘价，按当日交易所行情更正 {fmt(m.checks.sz_price_fixes ?? 0, 0)}{" "}
              个。成交量和金额沿用日线包口径，这两天可能少计。
            </p>
          )}
          {m && (
            <p>
              停牌估值保留四位小数。{m.checks.rounded_limits ?? 0} 个涨跌停价存在 0.0001
              元尾差，按报价单位取整。{m.checks.outside_limits ?? 0} 个开盘报价在所报上下限外，当次不撮合。
            </p>
          )}
        </details>
        {m && (
          <details className="eq-details">
            <summary>数据来源与校验值</summary>
            <div className="eq-source-links">
              {Object.entries(m.links).map(([k, v]) => (
                <a key={k} href={v} target="_blank" rel="noopener noreferrer">
                  {k} ↗
                </a>
              ))}
            </div>
            <small>行情指纹</small>
            <code>{m.fingerprint}</code>
            <small>原始月度包 SHA-256</small>
            <code>{m.source_sha256}</code>
          </details>
        )}
      </div>
    </Modal>
  )
}

export function Library({
  saved,
  edition,
  choose,
  dirty,
  close,
  remove,
}: {
  saved: Saved[]
  edition: Edition
  choose: (s: Study, row?: Saved) => void
  dirty: boolean
  remove: (v: Saved) => void
} & Close) {
  return (
    <Modal
      title="选择股票与 ETF 方案"
      subtitle="方案只保存在本机。重开时使用当前已校验的行情重算。"
      onDismiss={close}
    >
      <div className="eq-modal-content">
        {dirty && <p className="eq-banner">切换后将替换当前未保存的参数。</p>}
        {!!saved.length && (
          <>
            <h3>我的方案</h3>
            <div className="eq-options">
              {saved.map((r) => (
                <div key={r.id}>
                  <button onClick={() => choose(r.study, r)}>
                    <BookMarked />
                    <span>
                      <b>{r.study.name}</b>
                      <small>
                        {description(r.study)} · {r.updated.slice(0, 10)}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  <IconButton title={"删除 " + r.study.name} onClick={() => remove(r)}>
                    <Trash2 />
                  </IconButton>
                </div>
              ))}
            </div>
          </>
        )}
        <h3>从示例开始</h3>
        <div className="eq-options">
          {presets(edition).map((study) => (
            <div key={study.name}>
              <button onClick={() => choose(study)}>
                <ChartNoAxesCombined />
                <span>
                  <b>{study.name}</b>
                  <small>{description(study)}</small>
                </span>
                <ChevronRight />
              </button>
            </div>
          ))}
        </div>
        <p className="eq-note">
          示例使用 10 万元模拟本金。示例中的名称、权重和参数仅用于验证规则，不代表投资建议。
        </p>
      </div>
    </Modal>
  )
}
export function Save<T extends { name: string }>({
  study,
  record,
  save,
  close,
  busy,
  error,
}: {
  study: T
  record?: { study: T }
  save: (s: T, asNew: boolean) => void
  busy: boolean
  error: string
} & Close) {
  const [value, set] = useState(study.name)
  const ready = value.trim().length > 0 && !busy
  return (
    <Modal
      title="保存方案"
      subtitle={
        "sleeves" in study
          ? "保存当前比例和每条规则的独立副本。以后修改单策略不会改变这里的参数。"
          : "保留股票池、权重、周期、区间和费用。完整成交记录可在结果中导出。"
      }
      onDismiss={close}
    >
      <label className="eq-field">
        <b>方案名称</b>
        <input
          value={value}
          data-select-name
          onFocus={(e) => e.target.select()}
          maxLength={60}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      {error && <ErrorLine error={error} />}
      <div className="modal-footer">
        {record && (
          <Button
            disabled={!ready || value.trim() === record.study.name}
            onClick={() => save({ ...study, name: value.trim() }, true)}
          >
            另存为新方案
          </Button>
        )}
        <Button
          tone="solid"
          busy={busy}
          disabled={!ready}
          onClick={() => save({ ...study, name: value.trim() }, !record)}
        >
          {record ? "保存修改" : "保存到方案库"}
        </Button>
      </div>
    </Modal>
  )
}
export function ImportDialog({
  study,
  assets,
  seed,
  costs,
  revisit,
  edition,
  dirty,
  apply,
  close,
}: {
  study: Study
  assets: Assets
  seed?: string[]
  costs?: Pick<Study, "etf_fee_bps" | "etf_min_fee">
  revisit?: Revisit
  edition: Edition
  dirty: boolean
  apply: (s: Study, add: boolean) => void
} & Close) {
  const requested = seed ?? []
  const missing = requested.filter((s) => !assets.has(s))
  const added = requested.filter((s) => !study.fixed.some((f) => f.symbol === s))
  const fixed = appendFixed(study, added)
  const changed = revisit && revisit.fingerprints.PANEL !== edition.fingerprint
  const base = presets(edition)[0]
  const oldest = requested
    .map((s) => assets.get(s)?.listed ?? "")
    .sort()
    .at(-1)
  return (
    <Modal title={seed ? "从行情带入回测" : "打开复核参数"} onDismiss={close}>
      <div className="eq-modal-content">
        {seed ? (
          <>
            <div className="eq-options">
              {requested.map((s) => (
                <div key={s} className="eq-import-line">
                  <b>{name(assets, s)}</b>
                  <span>
                    {s} · {assets.get(s)?.listed ?? "本版未覆盖"}
                  </span>
                </div>
              ))}
            </div>
            <p className="eq-note">
              回测数据截至 {edition.last}。手选标的有事后选择偏差。新建方案按月等权调仓，也可以并入当前方案。
            </p>
            {oldest && oldest > base.start && (
              <small>含近期上市证券，请在回测前调整开始日，留出至少 20 个交易日。</small>
            )}
            {!!missing.length && (
              <p className="eq-warn">{missing.join("、")} 无可用历史，请检查上市日和数据版本。</p>
            )}
          </>
        ) : (
          revisit && (
            <>
              <h3>{revisit.study.name}</h3>
              <p>
                {description(revisit.study)} · {revisit.study.start} 至 {revisit.study.end}
              </p>
              {changed && <p className="eq-warn">行情指纹已变化。仅载入参数，历史结果请以原报告为准。</p>}
            </>
          )
        )}
        {dirty && <p className="eq-banner">新建或载入会替换未保存的草稿。</p>}
      </div>
      <div className="modal-footer">
        <Button onClick={close}>取消</Button>
        {seed ? (
          <>
            <Button
              disabled={
                !!missing.length ||
                !added.length ||
                fixed.length > 20 ||
                fixed.some((t) => +t.weight <= 0) ||
                (!!study.selector && left({ ...study, fixed }) <= 0)
              }
              onClick={() => apply({ ...study, fixed }, true)}
            >
              {study.selector ? "加入固定仓" : "按比例并入"}
            </Button>
            <Button
              tone="solid"
              disabled={!!missing.length}
              onClick={() => apply(handpicked(requested, edition, costs), false)}
            >
              新建等权方案
            </Button>
          </>
        ) : (
          revisit && (
            <Button tone="solid" onClick={() => apply(revisit.study, false)}>
              载入参数
            </Button>
          )
        )}
      </div>
    </Modal>
  )
}
export function Compare({
  value,
  saved,
  compare,
  busy,
  error,
  close,
}: { value: Study; saved: Saved[]; compare: (s: Study) => void; busy: boolean; error: string } & Close) {
  const items = [
    ...(value.frequency !== "once" ? [{ ...value, name: "期初持有", frequency: "once" as const }] : []),
    {
      ...value,
      name: value.frequency === "quarterly" ? "每月调仓" : "每季调仓",
      frequency: value.frequency === "quarterly" ? ("monthly" as const) : ("quarterly" as const),
    },
    ...(+value.slippage_bps <= 95
      ? [{ ...value, name: "滑点 +5 bp", slippage_bps: +value.slippage_bps + 5 }]
      : []),
    ...saved
      .filter((r) => r.study.name !== value.name)
      .map((r) => ({
        ...r.study,
        start: value.start,
        end: value.end,
        capital: value.capital,
        benchmark: value.benchmark,
      })),
  ]
  return (
    <Modal
      title="对照实验"
      subtitle="统一历史版本、日期、本金和基准。已保存方案沿用各自的费用与选股规则。"
      onDismiss={close}
    >
      <div className="eq-options">
        {items.map((s, i) => (
          <div key={i}>
            <button disabled={busy} onClick={() => compare(s)}>
              <span>
                <b>{s.name}</b>
                <small>
                  {description(s)} · 滑点 {s.slippage_bps} bp
                </small>
              </span>
              {busy ? <RefreshCw className="spin" /> : <ChevronRight />}
            </button>
          </div>
        ))}
      </div>
      {error && <ErrorLine error={error} />}
    </Modal>
  )
}
export function Export({ snapshot, assets, close }: { snapshot: Snapshot; assets: Assets } & Close) {
  const r = snapshot.result
  function targets() {
    const data = [
      encode([
        "信号日",
        "估值日",
        "信号日代码",
        "估值日代码",
        "目录简称",
        "调仓前数量",
        "调整前市值",
        "目标金额",
        "目标权重%",
        "收盘数量",
        "收盘市值",
        "收盘权重%",
        "偏差百分点",
        "冻结",
        "说明",
        "执行后总资产",
        "执行后现金",
        "应收",
      ]),
    ]
    for (const c of r.cycles)
      for (const x of closingRows(c)) {
        data.push(
          encode([
            c.signal,
            c.closing.day,
            x.symbol,
            x.code,
            name(assets, x.code),
            x.prior,
            x.before,
            x.target,
            x.weight,
            x.held,
            x.after,
            x.actual,
            x.deviation?.toFixed(6),
            x.locked ? "是" : "否",
            x.reason,
            c.closing.nav,
            c.closing.cash,
            c.closing.receivable,
          ]),
        )
      }
    saveCsv(data, "调仓偏差-" + r.run_id.slice(0, 10) + ".csv")
    close()
  }
  function orders() {
    const data = [
      encode([
        "信号日",
        "定量日",
        "执行日",
        "证券代码",
        "简称",
        "方向",
        "前收",
        "限价",
        "预留金额",
        "量上限",
        "计划股数",
        "可见开盘",
        "结果",
        "成交数量",
        "成交额",
        ...Object.values(costLabels),
        "成本",
        "现金",
        "事后全天成交量",
        "事后模拟成交占全天%",
      ]),
    ]
    for (const t of r.orders)
      data.push(
        encode([
          t.cycle,
          t.placed,
          t.day,
          t.symbol,
          name(assets, t.symbol),
          t.side === "buy" ? "买" : "卖",
          t.reference,
          t.limit,
          t.reserved,
          t.volume_cap,
          t.quantity,
          t.open,
          t.reason || "已成交",
          t.reason ? 0 : t.quantity,
          t.value,
          ...Object.keys(costLabels).map((k) => t.fees?.[k as keyof typeof costLabels]),
          t.cost,
          t.cash,
          t.day_volume,
          t.volume_pct,
        ]),
      )
    saveCsv(data, "委托-" + r.run_id.slice(0, 10) + ".csv")
    close()
  }
  const full = () => {
    saveBlob(
      new Blob([JSON.stringify(snapshot)], { type: "application/json" }),
      "回测-" + r.run_id.slice(0, 10) + ".json",
    )
    close()
  }
  return (
    <Modal title="导出本次回测" onDismiss={close}>
      <div className="eq-options">
        <div>
          <button onClick={full}>
            <FileJson />
            <span>
              <b>完整结果 · JSON</b>
              <small>规则、每日资产、调仓信号、成交、权益与数据指纹</small>
            </span>
            <Download />
          </button>
        </div>
        <div>
          <button onClick={orders}>
            <FileSpreadsheet />
            <span>
              <b>模拟委托 · CSV</b>
              <small>含跳过原因、数量、价格和费用明细</small>
            </span>
            <Download />
          </button>
        </div>
        <div>
          <button onClick={targets}>
            <FileSpreadsheet />
            <span>
              <b>调仓偏差 · CSV</b>
              <small>逐期比对目标与执行后收盘持仓</small>
            </span>
            <Download />
          </button>
        </div>
      </div>
      <p className="eq-note">
        运行编号 {r.run_id.slice(0, 16)} · 行情 {r.fingerprint.slice(0, 16)}
      </p>
    </Modal>
  )
}
