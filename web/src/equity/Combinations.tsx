import { StudyFiles } from "../lab/StudyFile"
import { WeightBar } from "../lab/WeightBar"
import { unique } from "../lab/model"
import { DocumentList, JoinOptions, useSaveShortcut } from "../lab/Library"
import { appKit } from "../desktop"
import { useInspector } from "../Inspector"
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import {
  BookMarked,
  ChevronRight,
  Database,
  LoaderCircle,
  Plus,
  RotateCcw,
  Save as SaveIcon,
  SlidersHorizontal,
  Trash2,
  X,
} from "lucide-react"
import { api, err, fmt, money, pct } from "../data"
import { Button, ErrorLine, Header, IconButton, Modal, useDesk } from "../ui"
import {
  ComboGallery,
  RecipeChoices,
  SplitDialog,
  presetsForPortfolios,
  tones as colors,
} from "./BasketTools"
import { isBasket } from "../allocation/model"
import { Dashboard } from "./Dashboard"
import { Verify } from "./Verify"
import { Dates, Numeric, Picker } from "./Editor"
import { description, Save } from "./Dialogs"
import {
  name,
  openingDate,
  percent,
  presets,
  root,
  type Assets,
  type Asset,
  type Saved,
  type Study,
  type Edition,
} from "./model"
import { BasketDetails, BasketExport, type Section } from "./BasketDetails"
import {
  exampleBasket,
  rebudget,
  addSleeve,
  totalWeight,
  basketIssue,
  type Basket,
  type SavedBasket,
  type BasketSnapshot,
  type BasketRevisit,
  type BasketResult,
} from "./basket"

type Props = {
  visible: boolean
  switcher: ReactNode
  assets: Assets
  catalog: Asset[]
  edition: Edition
  rules: Saved[]
  sources: () => void
  joining?: Study
  clear: () => void
  revisit?: BasketRevisit
}
type Draft = { study: Basket; base: Basket; record?: SavedBasket; imported?: boolean }
type Popup =
  | "library"
  | "delete"
  | "compare"
  | "save"
  | "export"
  | "benchmark"
  | "choose"
  | "verify"
  | "splits"
  | "recipes"
const same = (a: Basket, b: Basket) => JSON.stringify(a) === JSON.stringify(b)
function scrollToId(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }))
}

const describeBasket = (s: Basket) => s.sleeves.length + " 条策略 · " + money(s.capital, "CNY", 0)
export function Baskets({
  visible,
  switcher,
  assets,
  catalog,
  edition,
  rules,
  sources,
  joining,
  clear,
  revisit,
}: Props) {
  const { ask, open, navigate, close, notify, data } = useDesk()
  const [models, templates] = useState<Awaited<ReturnType<typeof presetsForPortfolios>>>()
  const [fromCatalog, useCatalog] = useState(false)
  const ready = data.status.allocation_ready
  const [draft, setDraft] = useState<Draft>()
  const [list, saveList] = useState<SavedBasket[]>([])
  const [value, show] = useState<BasketSnapshot>()
  const [busy, working] = useState(false),
    lock = useRef(false)
  const [error, fail] = useState(""),
    [warning, warn] = useState("")
  const [modal, dialog] = useState<Popup>()
  const [candidate, remove] = useState<SavedBasket>()
  const [other, compare] = useState<number>()
  const [selected, select] = useState<string>()
  const [section, pick] = useState<Section>("子策略")
  const [slot, replace] = useState<number>()
  const pane = useInspector({ id: "basket", label: "组合参数", main: 592, min: 326, max: 525, initial: 366 })
  const [mobile, edit] = useState(false)
  const s = draft?.study
  const edited = !!draft && !same(draft.study, draft.base)
  const dirty = edited || !!draft?.imported
  const issue = s ? basketIssue(s, edition, assets) : ""
  const stale = !!value && !!s && (!same(value.study, s) || value.result.fingerprint !== edition.fingerprint)
  const boot = useRef(false)
  const examples = useMemo(() => {
    const sample = models?.templates.satellite,
      basic = exampleBasket(edition)
    return sample && isBasket(sample) && sample.name !== basic.name ? [sample, basic] : [basic]
  }, [models, edition])
  useSaveShortcut(
    visible && !!s && !joining && !revisit,
    () => (issue ? notify(issue) : popup("save")),
    busy,
    "basket:" + (draft?.record?.id ?? s?.name),
  )
  useEffect(() => {
    if (visible && draft?.record) sessionStorage.setItem("qa-open-basket", draft.record.id)
  }, [visible, draft?.record])
  const first = useRef(false)
  const [retry, reload] = useState(0)
  useEffect(() => {
    if (!visible) return
    let active = true
    async function refresh() {
      if (lock.current) return
      try {
        const [items, available] = await Promise.all([
          api<SavedBasket[]>(root + "/studies?baskets=true"),
          ready ? presetsForPortfolios().catch(() => undefined) : undefined,
        ])
        if (!active) return
        saveList(items)
        templates(available)
        if (!first.current) {
          const record = items.find((r) => r.id === sessionStorage.getItem("qa-open-basket")) ?? items[0],
            sample = available?.templates.satellite,
            study = record?.study ?? (sample && isBasket(sample) ? sample : exampleBasket(edition))
          setDraft({ study, base: study, record })
          first.current = true
        }
      } catch (e) {
        if (active) fail(err(e))
      }
    }
    void refresh()
    window.addEventListener("focus", refresh)
    return () => {
      active = false
      window.removeEventListener("focus", refresh)
    }
  }, [visible, retry, ready])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  useEffect(() => {
    if (!visible || !s || issue || boot.current || joining || revisit) return
    boot.current = true
    void run(s)
  }, [visible, s, issue, joining, revisit])
  function popup(to?: Popup) {
    if (to === "choose") useCatalog(false)
    warn("")
    dialog(to)
  }
  async function action(cb: () => Promise<void>, inModal = false) {
    if (lock.current) return
    working(true)
    lock.current = true
    fail("")
    warn("")
    try {
      await cb()
    } catch (e) {
      ;(inModal ? warn : fail)(err(e))
    } finally {
      working(false)
      lock.current = false
    }
  }
  async function calculate(study: Basket) {
    const result = await api<BasketResult>(root + "/compose", { study, fingerprint: edition.fingerprint })
    show({ result, study, summary: edition })
    compare(undefined)
    select(undefined)
    pick("子策略")
    if (mobile) scrollToId("basket-dash")
    edit(false)
  }
  function run(study: Basket) {
    boot.current = true
    return action(() => calculate(study))
  }
  function choose(study: Basket, record?: SavedBasket, imported = false) {
    popup()
    boot.current = true
    setDraft({ study, base: study, record, imported })
    show(undefined)
    if (!imported && !basketIssue(study, edition, assets)) void run(study)
    else {
      edit(true)
      window.scrollTo(0, 0)
    }
  }
  function save(study: Basket, newCopy: boolean) {
    void action(async () => {
      const old = newCopy ? undefined : draft?.record
      const record = await api<SavedBasket>(
        root + "/studies" + (old ? "/" + old.id + "?version=" + old.version : ""),
        study,
        old ? "PUT" : "POST",
      )
      saveList([record, ...list.filter((x) => x.id !== record.id)])
      setDraft({ study: record.study, base: record.study, record })
      popup()
      notify(old ? "组合修改已保存" : "组合已保存在本机")
      if (!value || !same(record.study, value.study) || value.result.fingerprint !== edition.fingerprint) {
        try {
          await calculate(record.study)
        } catch (e) {
          fail(err(e))
        }
      }
    }, true)
  }
  function drop(entry: SavedBasket) {
    void action(async () => {
      await api(root + "/studies/" + entry.id + "?version=" + entry.version, {}, "DELETE")
      saveList(list.filter((x) => x.id !== entry.id))
      if (draft?.record?.id === entry.id) setDraft({ ...draft, record: undefined })
      popup("library")
    }, true)
  }
  function patch(v: Partial<Basket>) {
    if (draft) {
      setDraft({ ...draft, study: { ...draft.study, ...v } })
      fail("")
    }
  }
  function go(tab: Section) {
    pick(tab)
    scrollToId("basket-detail")
  }
  function point(day: string) {
    select(day)
    go("子策略")
  }
  function review() {
    if (!value || stale) return
    void action(() =>
      ask({
        mode: "backtest",
        question: "检查策略之间的资金分配、收益贡献、重复持仓和费用",
        experiment: { study: value.study, fingerprints: { PANEL: value.result.fingerprint } },
        online: false,
      }),
    )
  }
  function drill(study: Study) {
    if (!value || stale) return
    navigate("策略工作台")
    open({ name: "revisit", experiment: { study, fingerprints: { PANEL: value.result.fingerprint } } })
  }
  if (!s || !draft)
    return (
      <div className="lab eq">
        <Header title="策略组合" meta={switcher} />
        {error ? (
          <>
            <ErrorLine error={error} />
            <Button
              onClick={() => {
                fail("")
                reload(retry + 1)
              }}
            >
              重试
            </Button>
          </>
        ) : (
          <div className="eq-loading">
            <LoaderCircle className="spin" />
            读取组合参数…
          </div>
        )}
      </div>
    )
  function selectStrategy(t: Study) {
    if (!s) return
    patch({
      sleeves:
        slot == null
          ? addSleeve(s.sleeves, t)
          : s.sleeves.map((v, k) => (k === slot ? { ...v, study: t } : v)),
    })
    popup()
  }
  const r = value?.result
  const match = other != null ? r?.members[other] : undefined
  const total = totalWeight(s)
  const shared = r?.positions.filter((p) => p.members.length > 1).length ?? 0
  return (
    <div className={"lab eq eq-basket mixed-workspace " + (mobile ? "show-controls" : "")}>
      {appKit && visible && (
        <DocumentList
          title="组合"
          study={s}
          record={draft.record}
          dirty={dirty}
          saved={list}
          templates={examples}
          describe={describeBasket}
          choose={choose}
          locked={busy || !!modal || !!joining || !!revisit}
        />
      )}
      <Header title="策略组合" meta={switcher}>
        <Button tone="quiet" className="eq-version" onClick={sources}>
          <Database />
          回测至 {edition.last}
        </Button>
        {visible && (
          <StudyFiles
            target="basket"
            current={s}
            dirty={dirty}
            locked={busy || !!joining || !!revisit || !!modal}
            apply={(study) => choose(study, undefined, true)}
          />
        )}
        {(!appKit || !value || mobile) && (
          <Button onClick={() => popup("library")} disabled={busy}>
            <BookMarked />
            组合库
          </Button>
        )}
        <Button
          className="eq-edit-short"
          data-inspector="mixed"
          onClick={() => {
            edit(!mobile)
            window.scrollTo(0, 0)
          }}
        >
          <SlidersHorizontal />
          {mobile ? "查看结果" : "调参数"}
        </Button>
        <Button tone="soft" disabled={busy || !!issue} onClick={() => popup("save")}>
          <SaveIcon />
          {draft.record ? "保存修改" : "保存组合"}
        </Button>
        {value && r && pane.toggle}
      </Header>
      {error && (
        <div className="eq-error">
          <ErrorLine error={error} />
        </div>
      )}
      <div className="eq-grid" {...(value && r ? pane.layout : {})}>
        <div className="eq-primary">
          {value && r ? (
            <>
              <Dashboard
                snapshot={value}
                other={match ? { study: match.study, result: match } : undefined}
                assets={assets}
                stale={stale}
                example={!draft.record && !draft.imported && same(value.study, draft.base)}
                select={point}
                library={() => popup("library")}
                compare={() => popup("compare")}
                review={review}
                clear={() => compare(undefined)}
                exportRun={() => popup("export")}
                busy={busy}
                marked={selected}
                footer={
                  <div className="eq-dash-foot">
                    <button onClick={() => go("子策略")}>
                      子策略 <b>{r.members.length} 条</b>
                    </button>
                    <button onClick={() => go("交叉持仓")}>
                      交叉持仓 <b>{shared} 只</b>
                    </button>
                    <button onClick={() => go("成交与成本")}>
                      反向成交 <b>{r.conflicts.length} 组</b>
                    </button>
                    <button onClick={() => go("成交与成本")}>
                      总成本 <b>{money(r.stats.trade_cost)}</b>
                    </button>
                  </div>
                }
              />
              <div className="eq-method">
                <span>按初始比例分配 · 独立现金与费用</span>
                <span>手选标的有事后偏差</span>
                <div className="eq-method-actions">
                  {s.sleeves.length === 2 && (
                    <Button tone="link" disabled={busy || stale} onClick={() => popup("splits")}>
                      资金比例对照
                    </Button>
                  )}
                  {r.sessions >= 4 && (
                    <Button tone="link" disabled={busy || stale} onClick={() => popup("verify")}>
                      回放核验
                    </Button>
                  )}
                  <Button tone="link" onClick={sources}>
                    回测口径
                  </Button>
                </div>
              </div>
              {!!edition.uncovered_funds?.length && (
                <button className="eq-banner" onClick={sources}>
                  有 {edition.uncovered_funds.length} 个历史基金代码待核实，查看数据范围
                </button>
              )}
              {(r.stats.delistings > 0 || r.stats.exchanges > 0 || r.stats.liquidations > 0) && (
                <button className="eq-banner" onClick={() => go("成交与成本")}>
                  涉及 {r.stats.delistings} 笔零回收、{r.stats.exchanges} 笔合并转换和 {r.stats.liquidations}{" "}
                  笔 ETF 清算分配，请打开子策略核对权益记录。
                </button>
              )}
              {r.members.some((m) => !m.stats.trade_count) && (
                <button className="eq-banner" onClick={() => go("成交与成本")}>
                  有子策略未发生模拟成交。请检查分配金额、整手约束或筛选条件。
                </button>
              )}
              <BasketDetails
                snapshot={value}
                assets={assets}
                day={selected}
                select={point}
                section={section}
                show={pick}
                open={drill}
                disabled={stale || busy}
              />
            </>
          ) : (
            <div className="card eq-setup">
              {busy ? (
                <>
                  <LoaderCircle className="spin" />
                  <h2>分别重放各策略并合并每日资产</h2>
                </>
              ) : (
                <>
                  <h2>{s.name}</h2>
                  <p>{issue || "可调整组合本金、资金比例和回测区间。每条规则使用自己的调仓周期。"}</p>
                  <Button tone="solid" disabled={!!issue} onClick={() => run(s)}>
                    开始组合回测
                  </Button>
                  <Button className="eq-edit-short" onClick={() => edit(true)}>
                    查看参数
                  </Button>
                </>
              )}
            </div>
          )}
        </div>

        {value && r && pane.divider}
        <div className="card eq-editor">
          <div className="eq-editor-heading eq-between">
            <h2>
              <SlidersHorizontal />
              组合参数
            </h2>
            <div className="eq-menu">
              {models && (
                <Button tone="link" disabled={busy} onClick={() => popup("recipes")}>
                  组合预设
                </Button>
              )}
              <Button tone="link" disabled={busy || !edited} onClick={() => patch(draft.base)}>
                <RotateCcw />
                还原
              </Button>
            </div>
          </div>
          <div className="eq-form" tabIndex={0} role="region" aria-label="策略组合设置">
            <fieldset disabled={busy}>
              <section>
                <div className="eq-field">
                  <b>组合初始本金</b>
                  <Numeric
                    value={s.capital}
                    label="组合初始本金"
                    change={(capital) => patch({ capital })}
                    max={1e8}
                    min={0.01}
                    unit="元"
                  />
                </div>
                <Dates
                  s={s}
                  rules={s.sleeves.map((v) => v.study)}
                  assets={assets}
                  edition={edition}
                  patch={patch}
                />
                <button className="eq-between eq-setting" onClick={() => popup("benchmark")}>
                  <b>对照基准</b>
                  <span>
                    {s.benchmark ? name(assets, s.benchmark) : "无"}
                    <ChevronRight />
                  </span>
                </button>
              </section>
              <section>
                <div className="eq-between">
                  <h3>子策略与比例</h3>
                  <Button
                    tone="link"
                    disabled={s.sleeves.length >= 8}
                    onClick={() => {
                      replace(undefined)
                      popup("choose")
                    }}
                  >
                    <Plus />
                    添加策略
                  </Button>
                </div>
                <WeightBar
                  items={s.sleeves.map((v, i) => ({
                    name: v.study.name,
                    weight: v.weight,
                    tint: "var(--" + colors[i] + ")",
                  }))}
                  allocate={(w) =>
                    patch({ sleeves: s.sleeves.map((v, i) => ({ ...v, weight: i ? 100 - w : w })) })
                  }
                />
                {s.sleeves.map((v, k) => (
                  <div className="eq-sleeve" key={v.study.name}>
                    <button
                      className="eq-sleeve-name"
                      title={"更换策略 · " + description(v.study)}
                      onClick={() => {
                        replace(k)
                        popup("choose")
                      }}
                    >
                      <b>
                        <i style={{ background: "var(--" + colors[k] + ")" }} />
                        {v.study.name}
                      </b>
                      <small>
                        {money((+s.capital * +v.weight) / 100)} · {description(v.study)}
                      </small>
                    </button>
                    <Numeric
                      value={v.weight}
                      label={v.study.name + " 资金比例"}
                      min={0.01}
                      max={100}
                      unit="%"
                      change={(weight) =>
                        patch({ sleeves: s.sleeves.map((t, j) => (j === k ? { ...t, weight } : t)) })
                      }
                    />
                    <IconButton
                      title={"移除子策略 " + v.study.name}
                      disabled={s.sleeves.length <= 2}
                      onClick={() => patch({ sleeves: rebudget(s.sleeves.filter((_, j) => k !== j)) })}
                    >
                      <X />
                    </IconButton>
                  </div>
                ))}
                <div className="eq-between eq-wrap">
                  <small className={total === 100 ? "" : "eq-warn"}>合计 {pct(total)}</small>
                  <div className="eq-menu">
                    <Button tone="link" onClick={() => patch({ sleeves: rebudget(s.sleeves, true) })}>
                      等比例
                    </Button>
                    <Button
                      tone="link"
                      disabled={total === 100 || total === 0}
                      onClick={() => patch({ sleeves: rebudget(s.sleeves) })}
                    >
                      归一至 100%
                    </Button>
                  </div>
                </div>
              </section>
              <section>
                <h3>组合规则</h3>
                <p className="eq-note">
                  点击子策略名更换规则。起止日和基准统一，各自保留原费用、选股和调仓周期。仅期初分配资金，之后仓位随盈亏变化，策略间不划款。
                </p>
                <p className="eq-note">
                  可在策略工作台保存更多股票与 ETF 方案。组合从本机复制规则，不会更改原方案。
                </p>
              </section>
            </fieldset>
          </div>
          <div className="eq-run">
            {issue && (
              <p className="eq-warn" role="alert">
                {issue}
              </p>
            )}
            <Button tone="solid" disabled={!!issue} busy={busy} onClick={() => run(s)}>
              {busy ? "正在合并回放" : "运行组合回测"}
            </Button>
          </div>
        </div>
      </div>
      {modal === "benchmark" && (
        <Picker
          list={catalog}
          date={openingDate(edition, s.start, true)}
          chosen={[]}
          benchmark
          close={() => popup()}
          pick={(list) => {
            patch({ benchmark: list[0] ?? null })
            popup()
          }}
        />
      )}
      {modal === "save" && (
        <Save study={s} record={draft.record} save={save} close={() => popup()} busy={busy} error={warning} />
      )}
      {modal === "export" && value && <BasketExport value={value} close={() => popup()} />}
      {modal === "verify" && value && <Verify snapshot={value} close={() => popup()} />}
      {modal === "splits" && value && (
        <SplitDialog
          snapshot={value}
          close={() => popup()}
          apply={(sleeves) => {
            patch({ sleeves })
            popup()
            edit(true)
            window.scrollTo(0, 0)
            notify("比例已更新，运行组合回测即可查看明细")
          }}
        />
      )}
      {modal === "recipes" && models && (
        <Modal
          title="组合预设"
          subtitle="从 10 万元开始，按期初比例分成独立资金。打开后可调本金与比例。"
          onDismiss={() => popup()}
        >
          <div className="eq-modal-content">
            {dirty && <p className="eq-banner">选择后会替换当前未保存的组合参数。</p>}
            <ComboGallery models={models} choose={choose} />
          </div>
        </Modal>
      )}
      {modal === "choose" && (
        <Modal
          title={slot == null ? "添加子策略" : "更换子策略"}
          subtitle="同名策略只能使用一次。新增后按原相对比例重新分配。"
          onDismiss={() => popup()}
        >
          {models && (
            <div className="segments eq-sources" role="group" aria-label="子策略来源">
              <button aria-pressed={!fromCatalog} onClick={() => useCatalog(false)}>
                我的方案与示例
              </button>
              <button aria-pressed={fromCatalog} onClick={() => useCatalog(true)}>
                资产配置
              </button>
            </div>
          )}
          {models && fromCatalog ? (
            <RecipeChoices models={models} choose={selectStrategy} slot={slot} study={s} />
          ) : (
            <div className="eq-options">
              {[
                ...rules.map((r) => r.study),
                ...presets(edition).filter((p) => !rules.some((v) => v.study.name === p.name)),
              ].map((t, i) => {
                const used = s.sleeves.some((v, k) => v.study.name === t.name && k !== slot)
                return (
                  <div key={t.name}>
                    <button disabled={used} onClick={() => selectStrategy(t)}>
                      <span>
                        <b>{t.name}</b>
                        <small>
                          {i < rules.length ? "我的方案" : "示例"} · {description(t)}
                        </small>
                      </span>
                      {used ? <small>已加入</small> : <ChevronRight />}
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </Modal>
      )}
      {modal === "compare" && r && (
        <Modal
          title="叠加一条子策略曲线"
          subtitle="使用实际分到的初始资金计算，包含该策略自身的整手和成本限制。"
          onDismiss={() => popup()}
        >
          <div className="eq-options">
            {r.members.map((v, i) => (
              <div key={i}>
                <button
                  onClick={() => {
                    compare(i)
                    popup()
                    scrollToId("basket-dash")
                  }}
                >
                  <span>
                    <b>{v.study.name}</b>
                    <small>
                      初始 {money(v.stats.initial)} · 收益 {percent(v.stats.return_pct)} · 最大回撤{" "}
                      {pct(v.stats.max_drawdown)}
                    </small>
                  </span>
                  <ChevronRight />
                </button>
              </div>
            ))}
          </div>
        </Modal>
      )}
      {modal === "library" && (
        <Modal
          title="股票与 ETF 组合库"
          subtitle="选择组合后按当前历史版本重新计算。"
          onDismiss={() => popup()}
        >
          <div className="eq-modal-content">
            {dirty && <p className="eq-banner">选择后会替换当前未保存的组合参数。</p>}
            {models && (
              <Button onClick={() => popup("recipes")}>
                组合预设
                <ChevronRight />
              </Button>
            )}
            <div className="eq-options">
              {list.map((row) => (
                <div key={row.id}>
                  <button onClick={() => choose(row.study, row)}>
                    <BookMarked />
                    <span>
                      <b>{row.study.name}</b>
                      <small>
                        {row.study.sleeves.length} 条策略 · {row.study.start} 至 {row.study.end}
                      </small>
                    </span>
                    <ChevronRight />
                  </button>
                  <IconButton
                    title={"删除组合 " + row.study.name}
                    onClick={() => {
                      remove(row)
                      popup("delete")
                    }}
                  >
                    <Trash2 />
                  </IconButton>
                </div>
              ))}
              <div>
                <button onClick={() => choose(exampleBasket(edition))}>
                  <span>
                    <b>从示例新建</b>
                    <small>红利低波选股 60% · 股基等权 40%</small>
                  </span>
                  <ChevronRight />
                </button>
              </div>
            </div>
          </div>
        </Modal>
      )}
      {modal === "delete" && candidate && (
        <Modal title="删除策略组合" onDismiss={() => popup("library")}>
          <p>从本机移除「{candidate.study.name}」。独立保存的子策略和历史报告会保留。</p>
          {warning && <ErrorLine error={warning} />}
          <div className="modal-footer">
            <Button onClick={() => popup("library")}>取消</Button>
            <Button tone="danger" busy={busy} onClick={() => drop(candidate)}>
              确认删除
            </Button>
          </div>
        </Modal>
      )}
      {visible && joining && !modal && (
        <JoinStrategy
          strategy={joining}
          rules={rules}
          current={draft}
          dirty={dirty}
          edition={edition}
          list={list}
          busy={busy}
          cancel={clear}
          open={(next) => {
            clear()
            choose(next, undefined, true)
          }}
        />
      )}
      {visible && revisit && !modal && (
        <Modal title="打开组合复核参数" onDismiss={close}>
          <div className="eq-modal-content">
            <h3>{revisit.study.name}</h3>
            <p>
              {revisit.study.sleeves.length} 条独立策略 · {revisit.study.start} 至 {revisit.study.end}
            </p>
            {revisit.fingerprints.PANEL !== edition.fingerprint && (
              <p className="eq-warn">行情指纹已变化，原报告请按当时的数据解读。</p>
            )}
            {dirty && <small>载入会替换尚未保存的组合参数。</small>}
          </div>
          <div className="modal-footer">
            <Button onClick={close}>取消</Button>
            <Button
              disabled={busy}
              tone="solid"
              onClick={() => {
                close()
                choose(revisit.study, undefined, true)
              }}
            >
              载入组合
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function JoinStrategy({
  strategy,
  rules,
  current,
  dirty,
  edition,
  list,
  busy,
  cancel,
  open,
}: {
  strategy: Study
  rules: Saved[]
  current: Draft
  dirty: boolean
  edition: Edition
  list: SavedBasket[]
  busy: boolean
  cancel: () => void
  open: (b: Basket) => void
}) {
  const [pending, confirm] = useState<Basket>()
  const pairings = [
    ...rules.map((x) => ({ study: x.study, id: x.id, sample: false })),
    ...presets(edition).map((study, i) => ({ study, id: "sample-" + i, sample: true })),
  ].filter((r) => r.study.name !== strategy.name)
  const saved = [
    ...(dirty ? [{ study: current.study, id: "draft", draft: true }] : []),
    ...list.filter((x) => !dirty || x.id !== current.record?.id),
  ]
  const sameName = (b: Basket) => b.sleeves.some((x) => x.study.name === strategy.name)
  const destinations = saved.filter((x) => x.study.sleeves.length < 8 || sameName(x.study))
  const sample = !current.record && !dirty ? current.study : null
  const names = list.map((r) => r.study.name)
  function take(b: Basket, from?: Basket) {
    if (dirty && from !== current.study) confirm(b)
    else open(b)
  }
  function addTo(b: Basket) {
    take(
      {
        ...b,
        name: unique(b.name + (sameName(b) ? " · 副本" : " + " + strategy.name), names),
        sleeves: addSleeve(b.sleeves, strategy),
      },
      b,
    )
  }
  if (pending)
    return (
      <Modal title="放弃组合的未保存修改？" onDismiss={() => confirm(undefined)}>
        <p>
          打开「{pending.name}」会替换「{current.study.name}」的草稿。
        </p>
        <div className="modal-footer">
          <Button onClick={() => confirm(undefined)}>取消</Button>
          <Button tone="danger" onClick={() => open(pending)}>
            放弃修改并打开
          </Button>
        </div>
      </Modal>
    )
  return (
    <Modal
      title="加入股票与 ETF 组合"
      subtitle={"选择与「" + strategy.name + "」搭配的策略。两条策略各占 50%，可再调整。"}
      onDismiss={cancel}
    >
      <div className="stack">
        <JoinOptions
          items={destinations}
          choose={addTo}
          describe={(b) =>
            sameName(b)
              ? "替换同名策略，保留资金比例"
              : b.sleeves.length + " 条子策略 · 新策略约 " + fmt(100 / (b.sleeves.length + 1), 2) + "%"
          }
        />
        {sample && (
          <Button tone="link" disabled={busy} onClick={() => addTo(sample)}>
            {sameName(sample) ? "替换示例同名策略" : "加入示例副本"} · {sample.name}
          </Button>
        )}
        {[false, true].map((flag) => {
          const rows = pairings.filter((row) => row.sample === flag)
          if (!rows.length) return null
          return (
            <div className="stack tight" key={String(flag)}>
              <h3>{flag ? "内置示例" : "本机保存"}</h3>
              <div className="picker-list">
                {rows.map(({ study: other, id }) => (
                  <button
                    key={id}
                    type="button"
                    disabled={busy}
                    onClick={() =>
                      take({
                        name: unique(strategy.name + " + " + other.name, names),
                        capital: strategy.capital,
                        benchmark: strategy.benchmark,
                        start: strategy.start,
                        end: strategy.end,
                        sleeves: [
                          { study: strategy, weight: 50 },
                          { study: other, weight: 50 },
                        ],
                      })
                    }
                  >
                    <span>
                      <b>{other.name}</b>
                      <small>{description(other)}</small>
                    </span>
                    <ChevronRight />
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </div>
    </Modal>
  )
}
