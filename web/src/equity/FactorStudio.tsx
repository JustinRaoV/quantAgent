import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronLeft,
  ChevronRight,
  Database,
  Filter,
  Gauge,
  ListFilter,
  LoaderCircle,
  Plus,
  SlidersHorizontal,
} from "lucide-react"
import { useEffect, useState } from "react"
import { pct } from "../core/format"
import { api, err } from "../core/http"
import { useInspector } from "../Inspector"
import { Button, ErrorLine, IconButton, Modal } from "../ui"
import { FullScreen } from "./ScreenReview"
import { Histogram, HistoryCheck, Library } from "./Distribution"
import { Pool } from "./RuleSettings"
import { Evidence } from "./Evidence"
import { Condition, count, family, replaceBound } from "./FactorControls"
import {
  factor,
  features,
  fit,
  fundamental,
  labelBound,
  left,
  name,
  presets,
  recipes,
  root,
  type Assets,
  type Catalog,
  type Edition,
  type Feature,
  type Selector,
  type Study,
} from "./model"
import { color, figure, label, number, todayOrBefore, type Profile } from "./profile"
import { Draft, Ranking } from "./Ranking"

type Props = {
  study: Study
  assets: Assets
  edition: Edition
  catalog: Catalog
  edit: (s: Study) => void
  run: () => void
  back: () => void
  start?: Feature
  invalid: string
  busy: boolean
  data: () => void
  sync: () => void
  running: boolean
  reset: () => void
  dirty: boolean
}

export function FactorStudio(props: Props) {
  const {
    study: s,
    assets,
    edition,
    edit,
    back,
    run,
    start,
    invalid,
    busy,
    sync,
    running,
    dirty,
    reset,
  } = props
  const dates = edition.calendar ?? [],
    fin = edition.financial,
    sel = s.selector
  const [field, focus] = useState<Feature>(
    start ?? sel?.factors.find((f) => fundamental(f.field))?.field ?? (fin ? "pe_ttm" : "momentum60"),
  )
  const initial = dates[dates.findIndex((d) => d >= s.start) - 1]
  const pane = useInspector({
    id: "factor",
    label: "筛选与评分",
    main: 646,
    min: 294,
    max: 460,
    initial: 324,
    breakpoint: 1110,
  })
  const [date, setDate] = useState(() => todayOrBefore(dates, s.end) ?? edition.last)
  const [expanded, expand] = useState(false)
  const [view, tab] = useState<"profile" | "ic" | "blend">("profile")
  const [rule, bound] = useState<Feature>(),
    [presetsOpen, templates] = useState(false),
    [pool, show] = useState(false)
  const [check, explain] = useState<{ symbol: string; field: Feature }>()
  const [chosen, preview] = useState(false),
    [isOpen, library] = useState(false)
  const [response, set] = useState<{ key: string; data?: Profile; error?: string }>()
  const idx = dates.indexOf(date)
  const factors = sel?.factors ?? []
  const selected = factors.find((f) => f.field === field)
  const filter = sel?.bounds?.find((b) => b.field === field)
  const [override, direction] = useState<"high" | "low">()
  const dir = selected?.direction ?? override ?? features[field][1]
  const request = JSON.stringify({
    study: s,
    fingerprint: edition.fingerprint,
    signal: date,
    field,
    direction: dir,
  })
  const data = response?.key === request ? response.data : undefined
  const error = response?.key === request ? response.error : ""
  useEffect(() => {
    if (!sel || invalid || idx < 0) return
    let active = true
    const timer = window.setTimeout(() => {
      void api<Profile>(root + "/profile", JSON.parse(request))
        .then((data) => {
          if (active) set({ key: request, data })
        })
        .catch((e) => {
          if (active) set({ key: request, error: err(e) })
        })
    }, 100)
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [request, invalid, idx, sel])
  function select(k: Feature) {
    focus(k)
    direction(undefined)
    library(false)
    if (window.innerWidth <= 1110) document.getElementById("fl-panel")?.scrollIntoView({ block: "start" })
  }
  const change = (v: Partial<Selector>) => {
    if (!sel) return
    if (!pane.open && pane.available) pane.show(true)
    edit({ ...s, selector: { ...sel, ...v } })
  }
  const inspect = (symbol: string, field: Feature) => explain({ symbol, field })
  const testDay = (d: string) => {
    setDate(d)
    tab("profile")
  }
  const modify = (v: "low" | "high") => {
    if (selected) change({ factors: factors.map((f) => (f === selected ? { ...f, direction: v } : f)) })
    direction(v)
  }
  if (!sel) {
    const m = presets(edition)[0].selector!,
      n = 100 - Number(s.reserve_pct)
    return (
      <section className="card eq-setup">
        <Gauge />
        <h2>当前方案只含固定持仓</h2>
        <p>为股票选股预留一半的可投资资金，保留原固定标的的相对比例。保存前可随时恢复。</p>
        <Button
          disabled={n <= 0}
          tone="solid"
          onClick={() => edit({ ...s, selector: m, fixed: fit(s.fixed, n / 2) })}
        >
          在草稿中开启多因子选股
        </Button>
        <Button onClick={back}>返回固定配比</Button>
      </section>
    )
  }
  const basis = features[field][6],
    long = features[field][2],
    quant = data?.distribution
  const unavailable = fundamental(field) && (!fin || fin.through < date)
  const size = data?.screen.base
  const age = sel.max_report_days ?? 240
  const locked = !!invalid || !!error
  const remove = () => change({ bounds: sel.bounds?.filter((b) => b.field !== rule) })
  return (
    <div className="fl-page">
      <div className="fl-toolbar">
        <Button className="fl-mobile-catalog" onClick={() => library(true)}>
          <ListFilter />
          因子库
        </Button>
        <div className="fl-day">
          <span>信号日</span>
          <IconButton
            title="前一交易日"
            disabled={idx <= 0 || date <= edition.first}
            onClick={() => setDate(dates[idx - 1])}
          >
            <ChevronLeft />
          </IconButton>
          <input
            aria-label="研究信号日"
            type="date"
            min={edition.first}
            max={edition.last}
            value={date}
            onChange={(e) => {
              const day = e.target.value
              if (day >= edition.first && day <= edition.last) setDate(todayOrBefore(dates, day) ?? date)
            }}
          />
          <IconButton
            title="后一交易日"
            disabled={idx < 0 || idx === dates.length - 1}
            onClick={() => setDate(dates[idx + 1])}
          >
            <ChevronRight />
          </IconButton>
          <button
            className="fl-link"
            title="回测首次调仓的信号日"
            disabled={!initial || date === initial}
            onClick={() => testDay(initial)}
          >
            首次信号
          </button>
          <button className="fl-link" disabled={date === edition.last} onClick={() => setDate(edition.last)}>
            最新
          </button>
        </div>
        <button
          className="fl-jump"
          onClick={() => document.getElementById("fl-rules")?.scrollIntoView({ block: "start" })}
        >
          <SlidersHorizontal />
          筛选与评分
        </button>
        <button className="fl-source" onClick={props.data}>
          <Database />
          {fin ? "财报至 " + fin.latest + " · " + fin.periods + " 季" : "准备历史财报"}
          <ChevronRight />
        </button>
        <small>
          {date > s.end
            ? "晚于回测结束日，仅预览该日截面"
            : sel.require_calendar
              ? "仅用日历核验财报"
              : "公告次交易日起可用"}{" "}
          · 数据截止所选收盘
        </small>
        <Button tone="link" onClick={back}>
          <ArrowLeft />
          回到策略
        </Button>
        {pane.toggle}
      </div>
      <div className="fl-grid" {...pane.layout}>
        <Library field={field} select={select} data={data} ready={!!fin} model={sel} />
        <div className="fl-center" id="fl-panel">
          <section className="card fl-detail">
            <div className="fl-intro">
              <div className="fl-title">
                <h2>{label(field)}</h2>
                <span className="fl-chip">{family(field)}</span>
                <span className="fl-term">{basis}</span>
                <button
                  className="fl-direction"
                  onClick={() => modify(dir === "high" ? "low" : "high")}
                  title={selected ? "切换当前策略评分方向" : "切换研究方向"}
                >
                  {dir === "high" ? <ArrowUp /> : <ArrowDown />}
                  {dir === "high" ? "高值" : "低值"}优先
                </button>
              </div>
              <div className="fl-formula">{features[field][5]}</div>
              <p>{long}</p>
              <div className="fl-actions">
                <Button
                  tone={selected ? "soft" : ""}
                  disabled={
                    !!unavailable ||
                    (!selected && factors.length >= 8) ||
                    (!!selected && factors.length === 1)
                  }
                  onClick={() =>
                    change({
                      factors: selected
                        ? factors.filter((f) => f !== selected)
                        : [...factors, { ...factor(field), direction: dir }],
                    })
                  }
                >
                  {selected ? <Check /> : <Plus />}
                  {selected ? "已加入评分" : factors.length >= 8 ? "评分已满" : "加入评分"}
                </Button>
                <Button
                  disabled={!!unavailable || (!filter && (sel.bounds?.length ?? 0) >= 8)}
                  onClick={() => bound(field)}
                >
                  <Filter />
                  {filter ? labelBound(filter) : "设为条件"}
                </Button>
                <Button tone="link" disabled={!data || locked} onClick={() => expand(true)}>
                  查看全池
                  <ChevronRight />
                </Button>
              </div>
            </div>
            <div className="fl-tabs" aria-label="因子研究内容">
              <button aria-pressed={view === "profile"} onClick={() => tab("profile")}>
                截面分布
              </button>
              <button aria-pressed={view === "ic"} onClick={() => tab("ic")}>
                历史检验
              </button>
              <button aria-pressed={view === "blend"} onClick={() => tab("blend")}>
                组合贡献
              </button>
            </div>
            {unavailable ? (
              <div className="fl-install">
                <Database />
                <h3>{fin ? "财报未覆盖研究日期" : "接入按公告日记录的历史财报"}</h3>
                <p>
                  {fin
                    ? "请更新历史财报或选择更早日期。"
                    : "首次下载公开历史快照及分期报表，需约 1.8 GB 临时空间，支持停止和续传。完成后可离线使用。"}
                </p>
                <Button tone="solid" disabled={running} onClick={sync}>
                  {running ? "同步中" : fin ? "更新历史财报" : "同步历史财报"}
                </Button>
              </div>
            ) : locked ? (
              <div className="fl-install">
                <ErrorLine error={invalid || error} />
                <Button onClick={back}>调整策略参数</Button>
              </div>
            ) : view === "ic" ? (
              <HistoryCheck
                key={field}
                study={s}
                field={field}
                signal={date}
                direction={dir}
                fingerprint={edition.fingerprint}
                go={testDay}
              />
            ) : !data || !quant ? (
              <div role="status" className="eq-loading">
                <LoaderCircle className="spin" />
                读取截面…
              </div>
            ) : view === "profile" ? (
              <>
                <div className="fl-stats">
                  <div>
                    <small>有效覆盖</small>
                    <b>{size ? pct((quant.valid / size) * 100, 1) : "—"}</b>
                  </div>
                  <div>
                    <small>有效 / 缺失</small>
                    <b>
                      {count(quant.valid)} <small>/ {count(data.screen.base - quant.valid)}</small>
                    </b>
                  </div>
                  <div>
                    <small>池内中位</small>
                    <b>{figure(field, quant.quantiles[4])}</b>
                  </div>
                  <div>
                    <small>入选中位</small>
                    <b>{figure(field, data.median)}</b>
                  </div>
                </div>
                <Histogram data={data} field={field} key={field + date} />
              </>
            ) : (
              <div className="fl-exposures">
                <h3>入选股票的平均评分贡献</h3>
                <small>建仓预览 {data.screen.selected} 只 · 固定持仓与现金不参与评分</small>
                {data.exposure.map((e) => (
                  <button key={e.field} onClick={() => select(e.field)}>
                    <span>
                      {label(e.field)}
                      <small>权重 {pct(e.weight, 1)}</small>
                    </span>
                    <i>
                      <i style={{ width: (e.points ?? 0) + "%", background: color(family(e.field)) }} />
                    </i>
                    <b>{number(e.points)} 分</b>
                  </button>
                ))}
                <h3>与{label(field)}的秩相关</h3>
                <small>按筛选前各对共同有效样本计算，使用原值方向。较高绝对值提示可能重复计分。</small>
                {Object.entries(data.correlations).map(([k, x]) => (
                  <button key={k} onClick={() => select(k as Feature)}>
                    <span>{label(k as Feature)}</span>
                    <i>
                      <i
                        style={{
                          width: Math.abs(x ?? 0) * 100 + "%",
                          background: (x ?? 0) < 0 ? "var(--cyan)" : "var(--line)",
                        }}
                      />
                    </i>
                    <b>{number(x, 3)}</b>
                  </button>
                ))}
              </div>
            )}
          </section>
          {data && data.available && !locked && (
            <Ranking
              data={data}
              assets={assets}
              focus={field}
              inspect={inspect}
              tab={chosen}
              change={preview}
              model={sel}
            />
          )}
        </div>
        {pane.divider}
        <Draft
          study={s}
          profile={data}
          edit={change}
          choose={select}
          bound={bound}
          templates={() => templates(true)}
          pool={() => show(true)}
          invalid={invalid}
          run={run}
          busy={busy}
          dirty={dirty}
          reset={reset}
          ready={!!fin}
        />
      </div>
      {expanded && (
        <FullScreen
          preview
          snapshot={{ study: s, result: { fingerprint: edition.fingerprint } }}
          cycle={{ signal: date, prior: [] }}
          catalog={props.catalog}
          assets={assets}
          close={() => expand(false)}
        />
      )}
      {isOpen && (
        <Modal title="选择研究因子" onDismiss={() => library(false)}>
          <Library field={field} select={select} data={data} ready={!!fin} model={sel} />
        </Modal>
      )}
      {rule && (
        <Condition
          field={rule}
          prior={sel.bounds?.find((b) => b.field === rule)}
          remove={() => {
            remove()
            bound(undefined)
          }}
          apply={(b) => {
            change({ bounds: replaceBound(sel, b) })
            bound(undefined)
            preview(true)
          }}
          close={() => bound(undefined)}
        />
      )}
      {pool && (
        <Pool
          s={sel}
          budget={(+s.capital * left(s)) / 100 / sel.count}
          close={() => show(false)}
          change={(v) => {
            change(v)
            show(false)
          }}
        />
      )}
      {presetsOpen && (
        <Modal
          title="套用因子组合"
          subtitle="仅替换草稿中的评分因子和条件，保留股票池、固定持仓、资金及交易参数。"
          onDismiss={() => templates(false)}
        >
          <div className="fl-recipes">
            {recipes.map((r) => (
              <button
                key={r.name}
                onClick={() => {
                  change({ factors: r.factors, bounds: r.bounds })
                  select(r.factors[0].field)
                  templates(false)
                  preview(true)
                }}
              >
                <b>
                  {r.name}
                  <ChevronRight />
                </b>
                <span>{r.details}</span>
                <small>{r.factors.map((f) => label(f.field) + " " + f.weight + "%").join(" · ")}</small>
                <small>门槛　{r.bounds.map((b) => label(b.field) + " " + labelBound(b)).join(" · ")}</small>
              </button>
            ))}
          </div>
        </Modal>
      )}
      {check && (
        <Evidence
          {...check}
          title={name(assets, check.symbol)}
          signal={date}
          maxAge={age}
          requireCalendar={sel.require_calendar}
          fingerprint={edition.fingerprint}
          close={() => explain(undefined)}
        />
      )}
    </div>
  )
}
