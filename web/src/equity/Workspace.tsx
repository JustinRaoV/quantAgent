import { readSequence } from "../core/reads"
import { useSaveShortcut } from "../lab/Library"
import { useInspector } from "../Inspector"
import type { StudyLaunch } from "../optimize/model"
import { StudyFiles } from "../lab/StudyFile"
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react"
import { BookMarked, Database, LoaderCircle, Save as SaveIcon, SlidersHorizontal } from "lucide-react"
import { api, err } from "../core/http"
import { fmt } from "../core/format"
import { Button, ErrorLine, Header, Modal, useDesk } from "../ui"
import { Audit } from "./Audit"
import { Dashboard, type AuditTab } from "./Dashboard"
import { Editor } from "./Editor"
import { FactorStudio } from "./FactorStudio"
import { Verify } from "./Verify"
import { Baskets } from "./Combinations"
import type { BasketRevisit } from "./basket"
import { Compare, Export, ImportDialog, Library, Save, Versions } from "./Dialogs"
import {
  presets,
  handpicked,
  root,
  validate,
  type Catalog,
  type Feature,
  type Job,
  type Result,
  type Revisit,
  type Saved,
  type Snapshot,
  type Study,
} from "./model"
import "./equity.css"
import "./factors.css"

const Optimizer = lazy(() => import("../optimize/Optimizer"))

type Popup = "library" | "data" | "save" | "compare" | "export" | "remove" | "verify"
type Props = {
  launch?: StudyLaunch
  research: boolean
  optimizing: boolean
  changeMode: (mode: "stocks" | "factors") => void
  visible: boolean
  multi: boolean
  seed?: string[]
  direct?: boolean
  costs?: Pick<Study, "etf_fee_bps" | "etf_min_fee">
  inbound?: Study
  revisit?: Revisit
  basketReview?: BasketRevisit
  switcher: ReactNode
}
type Draft = { study: Study; base: Study; record?: Saved; imported?: boolean }
const scroll = (id: string) =>
  requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ block: "start" }))
const same = (a: Study, b: Study) => JSON.stringify(a) === JSON.stringify(b)
export default function Equities({
  launch,
  visible,
  multi,
  seed,
  direct,
  costs,
  inbound,
  revisit,
  basketReview,
  switcher,
  research,
  optimizing,
  changeMode,
}: Props) {
  const [focus, selectFactor] = useState<Feature>()
  const { close, notify, ask, navigate } = useDesk()
  const [joining, propose] = useState<Study>()
  const [openedBasket, basket] = useState(false)
  useEffect(() => {
    if (visible && multi) basket(true)
  }, [visible, multi])
  const [catalog, setCatalog] = useState<Catalog>()
  const [saved, setSaved] = useState<Saved[]>([])
  const [draft, update] = useState<Draft>()
  const [job, setJob] = useState<Job>({ running: false })
  const [modal, open] = useState<Popup>()
  const [deleting, remove] = useState<Saved>()
  const [error, fail] = useState("")
  const [actionError, setActionError] = useState("")
  const [busy, working] = useState(false)
  const [snapshot, result] = useState<Snapshot>()
  const [other, alternative] = useState<Snapshot>()
  const [tab, pick] = useState<AuditTab>("选股与调仓")
  const [index, change] = useState(0)
  const pane = useInspector({ id: "equity", label: "策略参数", main: 592, min: 326, max: 525, initial: 366 })
  const [mobile, expand] = useState(false)
  const lock = useRef(false)
  const boot = useRef(false)
  const [reads] = useState(readSequence)
  const s = draft?.study
  const edition = catalog?.summary
  const changed = !!draft && !same(draft.study, draft.base)
  const dirty = changed || !!draft?.imported
  const assets = useMemo(() => {
    const lookup = new Map((catalog?.assets ?? []).map((a) => [a.symbol, a]))
    catalog?.assets.forEach((a) => {
      if (a.previous) lookup.set(a.previous.symbol, a)
    })
    return lookup
  }, [catalog])
  const issue = s && edition ? validate(s, edition, assets) : ""
  const stale =
    !!snapshot && !!s && (!same(snapshot.study, s) || snapshot.result.fingerprint !== edition?.fingerprint)
  const refresh = useCallback(async () => {
    const current = reads.begin()
    try {
      const [c, list] = await Promise.all([api<Catalog>(root), api<Saved[]>(root + "/studies")])
      if (!current()) return
      setCatalog(c)
      setSaved(list)
      setJob(c.job)
      if (c.summary) {
        const record = list.find((r) => r.id === sessionStorage.getItem("qa-open-mixed")) ?? list[0]
        const initial = record?.study ?? presets(c.summary)[0]
        update((old) => old ?? { study: initial, base: initial, record })
      }
    } catch (e) {
      if (current()) fail(err(e))
    }
  }, [reads])
  useEffect(() => {
    if (!visible) return
    void refresh()
    // Cross-tab updates can replace both the installed edition and saved studies.
    // Loading the catalog never overwrites an existing draft.
    const focus = () => {
      if (!lock.current) void refresh()
    }
    window.addEventListener("focus", focus)
    return () => {
      reads.invalidate()
      window.removeEventListener("focus", focus)
    }
  }, [visible, reads, refresh])
  useEffect(() => {
    if (!job.running) return
    let active = true
    const id = setInterval(() => {
      void api<Job>(root + "/sync")
        .then((v) => {
          if (!active) return
          setJob(v)
          if (!v.running) {
            active = false
            void refresh()
          }
        })
        .catch((e) => {
          if (active) setActionError(err(e))
        })
    }, 1500)
    return () => {
      active = false
      clearInterval(id)
    }
  }, [job.running, refresh])
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  const runInitial = useEffectEvent((study: Study) => run(study))
  useEffect(() => {
    if (
      boot.current ||
      !edition ||
      !s ||
      !visible ||
      multi ||
      research ||
      optimizing ||
      seed ||
      revisit ||
      issue
    )
      return
    boot.current = true
    void runInitial(s)
  }, [edition, s, visible, multi, research, optimizing, seed, revisit, issue])
  function popup(value?: Popup) {
    setActionError("")
    open(value)
  }
  async function action(cb: () => Promise<void>, inModal = false) {
    if (lock.current) return
    working(true)
    lock.current = true
    setActionError("")
    fail("")
    try {
      await cb()
    } catch (e) {
      ;(inModal ? setActionError : fail)(err(e))
    } finally {
      working(false)
      lock.current = false
    }
  }
  function sync() {
    void action(async () => {
      setJob(await api<Job>(root + "/sync", {}, job.running ? "DELETE" : "POST"))
    }, true)
  }
  function financialSync(allPeriods = false) {
    void action(
      async () =>
        setJob(await api<Job>(root + "/financials" + (allPeriods ? "?all_periods=true" : ""), {}, "POST")),
      !!modal,
    )
  }
  function show(snapshot: Snapshot) {
    result(snapshot)
    alternative(undefined)
    change(snapshot.result.cycles.length - 1)
    pick("选股与调仓")
    expand(false)
  }
  async function calculate(study: Study) {
    if (!edition) throw new Error("请先同步历史行情")
    const value = await api<Result>(root + "/replay", { study, fingerprint: edition.fingerprint })
    return { study, result: value, summary: edition }
  }
  async function run(study: Study) {
    boot.current = true
    await action(async () => {
      show(await calculate(study))
      if (research) changeMode("stocks")
      if (mobile) scroll("eq-dash")
    })
  }
  function choose(next: Study, row?: Saved) {
    update({ study: next, base: next, record: row })
    popup()
    fail("")
    boot.current = true
    result(undefined)
    alternative(undefined)
    if (edition && !validate(next, edition, assets)) void run(next)
  }
  function save(study: Study, asNew: boolean) {
    void action(async () => {
      const old = asNew ? undefined : draft?.record
      const record = await api<Saved>(
        root + "/studies" + (old ? "/" + old.id + "?version=" + old.version : ""),
        study,
        old ? "PUT" : "POST",
      )
      setSaved([record, ...saved.filter((x) => x.id !== record.id)])
      update({ study: record.study, base: record.study, record })
      popup()
      notify("方案已保存在本机")
      if (!snapshot || !same(snapshot.study, record.study)) {
        try {
          show(await calculate(record.study))
        } catch (e) {
          fail(err(e))
        }
      }
    }, true)
  }
  function drop(r: Saved) {
    void action(async () => {
      await api(root + "/studies/" + r.id + "?version=" + r.version, {}, "DELETE")
      setSaved(saved.filter((x) => x.id !== r.id))
      if (draft?.record?.id === r.id) update({ ...draft, record: undefined })
      popup("library")
    }, true)
  }
  function review() {
    if (!snapshot || stale) return
    void action(() =>
      ask({
        mode: "backtest",
        question: "复核选股依据、成交约束、分段表现与成本敏感度",
        experiment: { study: snapshot.study, fingerprints: { PANEL: snapshot.result.fingerprint } },
        online: false,
      }),
    )
  }
  function go(t: AuditTab) {
    pick(t)
    scroll("eq-audit")
  }
  function select(d: string) {
    if (!snapshot) return
    change(
      Math.max(
        0,
        snapshot.result.cycles.findLastIndex((c) => c.first <= d),
      ),
    )
    go("选股与调仓")
  }
  const input = !!(seed || revisit) && visible && !multi
  const showList = visible && !multi && !research && !optimizing && !!edition
  useSaveShortcut(
    showList && !input && !!s,
    () => (issue ? notify(issue) : popup("save")),
    busy,
    "study:" + (draft?.record?.id ?? s?.name),
  )
  const incoming = useMemo(() => {
    if (!input || !direct || !seed?.length || !edition || dirty || !draft) return
    const next = handpicked(seed, edition, costs)
    return validate(next, edition, assets) ? undefined : next
  }, [input, direct, seed, edition, dirty, draft, assets, costs])
  const applyIncoming = useEffectEvent((study: Study) => {
    close()
    boot.current = true
    update({ study, base: study, imported: true })
    result(undefined)
    alternative(undefined)
    expand(false)
    void run(study)
  })
  useEffect(() => {
    if (incoming && !busy && !lock.current) applyIncoming(incoming)
  }, [incoming, busy])
  useEffect(() => {
    if (visible && !multi && draft?.record) sessionStorage.setItem("qa-open-mixed", draft.record.id)
  }, [visible, multi, draft?.record])
  return (
    <>
      <div hidden={!!(multi && edition)}>
        <div
          className={
            "lab eq " +
            (!research && !optimizing && edition ? "mixed-workspace " : "") +
            (optimizing ? "is-optimization " : "") +
            (mobile ? "show-controls" : "")
          }
        >
          <Header title={multi ? "策略组合" : "策略工作台"} meta={switcher}>
            <Button tone="quiet" className="eq-version" onClick={() => popup("data")} disabled={!catalog}>
              <Database />
              {job.running ? "同步 " + job.progress + "%" : edition ? "回测至 " + edition.last : "回测数据"}
            </Button>
            {visible && !research && !optimizing && s && edition && (
              <StudyFiles
                target="mixed"
                current={s}
                dirty={dirty}
                locked={busy || !!input || !!modal}
                apply={(study) => {
                  fail("")
                  boot.current = true
                  update({ study, base: study, imported: true })
                  result(undefined)
                  alternative(undefined)
                  expand(true)
                }}
              />
            )}
            {!optimizing && (
              <>
                <Button onClick={() => popup("library")} disabled={!edition || busy}>
                  <BookMarked />
                  方案库
                </Button>
                {!research && (
                  <Button
                    className="eq-edit-short"
                    data-inspector="mixed"
                    onClick={() => {
                      expand(!mobile)
                      window.scrollTo(0, 0)
                    }}
                    disabled={!edition}
                  >
                    <SlidersHorizontal />
                    {mobile ? "查看结果" : "调参数"}
                  </Button>
                )}
                <Button
                  tone={research ? "solid" : "soft"}
                  onClick={() => popup("save")}
                  disabled={!s || busy || !!issue}
                >
                  <SaveIcon />
                  {dirty && draft?.record ? "保存修改" : "保存方案"}
                </Button>
                {!research && snapshot && pane.toggle}
              </>
            )}
          </Header>
          {catalog && job.running && (
            <div className="eq-status" role="status">
              <span>{job.phase}</span>
              <progress aria-label="正在同步历史行情" max="100" value={job.progress ?? 0} />
              <button onClick={sync}>停止同步</button>
            </div>
          )}
          {error && (
            <div className="eq-error">
              <ErrorLine error={error} />
              {!catalog && (
                <Button
                  onClick={() => {
                    fail("")
                    void refresh()
                  }}
                >
                  重试
                </Button>
              )}
            </div>
          )}
          {!catalog && !error && (
            <div className="eq-loading">
              <LoaderCircle className="spin" />
              校验本机回测行情…
            </div>
          )}
          {catalog && !edition && (
            <section className="card eq-setup">
              <Database />
              <h2>准备历史股票池</h2>
              {input && seed?.length ? (
                <div className="eq-incoming" role="group" aria-label="待导入标的">
                  <b>待导入 {seed.length} 只</b>
                  {seed.map((symbol) => (
                    <span key={symbol}>{symbol}</span>
                  ))}
                </div>
              ) : null}
              <p>
                混合回测需要逐日核对上市和退市、停牌、分红与成交条件。首次同步沪深历史库，后续可离线复用。
              </p>
              {input && seed?.length ? (
                <p>今天筛出的标的带有事后选择偏差。回测只检验这组持仓的历史表现。</p>
              ) : null}
              <small>仅同步公开行情 · 下载约 1 GB · 临时空间约 5 GB</small>
              {catalog.error && catalog.error !== "尚无历史回测数据，请先同步" && (
                <ErrorLine error={catalog.error} />
              )}
              {(job.error || actionError) && <ErrorLine error={job.error || actionError} />}
              <Button tone="solid" disabled={busy || job.running} onClick={sync}>
                {job.running ? "同步中" : "同步历史库"}
              </Button>
              {input && seed?.length ? (
                <Button
                  tone="link"
                  onClick={() => {
                    close()
                    navigate("行情与估值")
                  }}
                >
                  返回行情调整标的
                </Button>
              ) : (
                (input || basketReview) && (
                  <Button tone="link" onClick={close}>
                    取消本次导入
                  </Button>
                )
              )}
            </section>
          )}
          {catalog && edition && s && draft && (
            <>
              {optimizing && (
                <Suspense fallback={<LoaderCircle className="spin" aria-label="正在载入策略优化" />}>
                  <Optimizer
                    key={launch?.visit}
                    initial={launch}
                    edition={edition}
                    visible={visible}
                    busy={busy || job.running}
                    assets={assets}
                    study={s}
                    dirty={dirty}
                    examine={(k) => {
                      selectFactor(k)
                      changeMode("factors")
                    }}
                    sync={() => popup("data")}
                    replay={(next) => {
                      update({ study: next, base: next, imported: true })
                      result(undefined)
                      alternative(undefined)
                      expand(false)
                      changeMode("stocks")
                      void run(next)
                    }}
                  />
                </Suspense>
              )}
              {research && (job.error || actionError) && <ErrorLine error={job.error || actionError} />}
              {research && (
                <FactorStudio
                  catalog={catalog}
                  start={focus}
                  study={s}
                  assets={assets}
                  edition={edition}
                  edit={(study) => {
                    update({ ...draft, study })
                    fail("")
                  }}
                  back={() => changeMode("stocks")}
                  run={() => void run(s)}
                  invalid={issue}
                  busy={busy}
                  running={job.running}
                  sync={() => financialSync()}
                  data={() => popup("data")}
                  reset={() => {
                    update({ ...draft, study: draft.base })
                    fail("")
                  }}
                  dirty={changed}
                />
              )}
              <div hidden={research || optimizing}>
                <div className="eq-grid" {...(snapshot ? pane.layout : {})}>
                  <div className="eq-primary">
                    {snapshot ? (
                      <>
                        <Dashboard
                          snapshot={snapshot}
                          other={other}
                          assets={assets}
                          select={select}
                          stale={stale}
                          tab={go}
                          example={!draft.record && !draft.imported && same(snapshot.study, draft.base)}
                          library={() => popup("library")}
                          join={() => {
                            propose(snapshot.study)
                            navigate("策略组合")
                          }}
                          compare={() => popup("compare")}
                          exportRun={() => popup("export")}
                          clear={() => alternative(undefined)}
                          review={review}
                          busy={busy}
                          marked={snapshot.result.cycles[index]?.first}
                        />
                        <div className="eq-method">
                          <button onClick={() => popup("data")}>
                            <Database />
                            {fmt(edition.stocks, 0)} 只历史股票 · 含 {edition.delisted} 只退市
                          </button>
                          <span>前收决策 · 后续开盘尝试成交</span>
                          <div className="eq-method-actions">
                            {snapshot.result.sessions >= 4 && (
                              <Button tone="link" disabled={busy || stale} onClick={() => popup("verify")}>
                                回放核验
                              </Button>
                            )}
                            <Button tone="link" onClick={() => popup("data")}>
                              回测口径
                            </Button>
                          </div>
                        </div>
                        {!!edition.uncovered_funds?.length && (
                          <button className="eq-banner" onClick={() => popup("data")}>
                            有 {edition.uncovered_funds.length} 个历史基金代码待核实，查看数据范围
                          </button>
                        )}
                        {snapshot.result.stats.delistings > 0 && (
                          <button className="eq-banner" onClick={() => go("权益事件")}>
                            持有期间 {snapshot.result.stats.delistings} 笔股票退市按零回收计。查看权益事件
                          </button>
                        )}
                        {snapshot.result.stats.exchanges > 0 && (
                          <button className="eq-banner" onClick={() => go("权益事件")}>
                            持有期间有 {snapshot.result.stats.exchanges}{" "}
                            只证券涉及合并或转换。查看冻结与转入记录
                          </button>
                        )}
                        {snapshot.result.stats.liquidations > 0 && (
                          <button className="eq-banner" onClick={() => go("权益事件")}>
                            期内收到 {snapshot.result.stats.liquidations} 笔 ETF
                            清算分配。核对发放日、金额与公告
                          </button>
                        )}
                        {snapshot.result.stats.trade_count === 0 && (
                          <button className="eq-banner" onClick={() => go("成交与成本")}>
                            区间内没有模拟成交。检查持股数、交易单位、筛选门槛和委托明细。
                          </button>
                        )}
                        {snapshot.result.fingerprint === edition.fingerprint && (
                          <Audit
                            key={snapshot.result.run_id}
                            assets={assets}
                            snapshot={snapshot}
                            catalog={catalog}
                            index={index}
                            tab={tab}
                            change={change}
                            pick={go}
                            select={select}
                          />
                        )}
                      </>
                    ) : (
                      <div className="card eq-setup">
                        {busy ? (
                          <>
                            <LoaderCircle className="spin" />
                            <h2>逐期计算历史持仓</h2>
                          </>
                        ) : (
                          <>
                            <h2>{s.name}</h2>
                            <p>{issue || "检查策略参数后运行回测，结果只用于本机研究。"}</p>
                            <Button tone="solid" disabled={!!issue} onClick={() => run(s)}>
                              开始回测
                            </Button>
                            <Button className="eq-edit-short" onClick={() => expand(true)}>
                              查看参数
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                  {snapshot && pane.divider}
                  <Editor
                    key={draft.record?.id ?? draft.base.name}
                    research={(field) => {
                      selectFactor(field)
                      changeMode("factors")
                    }}
                    s={s}
                    assets={assets}
                    edition={edition}
                    list={catalog.assets}
                    edit={(study) => {
                      update({ ...draft, study })
                      fail("")
                    }}
                    reset={() => {
                      update({ ...draft, study: draft.base })
                      fail("")
                    }}
                    run={() => void run(s)}
                    busy={busy}
                    invalid={issue}
                    dirty={changed}
                  />
                </div>
              </div>
              {input && !incoming && !modal && (
                <ImportDialog
                  costs={costs}
                  study={s}
                  edition={edition}
                  assets={assets}
                  seed={seed}
                  revisit={revisit}
                  dirty={dirty}
                  close={close}
                  apply={(next, add) => {
                    close()
                    fail("")
                    boot.current = true
                    update(add ? { ...draft, study: next } : { study: next, base: next, imported: true })
                    result(undefined)
                    alternative(undefined)
                    expand(true)
                  }}
                />
              )}
              {modal === "library" && (
                <Library
                  saved={saved}
                  edition={edition}
                  choose={choose}
                  dirty={dirty}
                  close={() => popup()}
                  remove={(row) => {
                    remove(row)
                    popup("remove")
                  }}
                />
              )}
              {modal === "remove" && deleting && (
                <Modal title="删除方案" onDismiss={() => popup("library")}>
                  <p>从本机移除「{deleting.study.name}」的保存参数。已有研究报告保留。</p>
                  {actionError && <ErrorLine error={actionError} />}
                  <div className="modal-footer">
                    <Button onClick={() => popup("library")}>取消</Button>
                    <Button busy={busy} tone="danger" onClick={() => drop(deleting)}>
                      确认删除
                    </Button>
                  </div>
                </Modal>
              )}
              {modal === "save" && (
                <Save
                  study={s}
                  record={draft.record}
                  save={save}
                  busy={busy}
                  error={actionError}
                  close={() => popup()}
                />
              )}
              {modal === "export" && snapshot && (
                <Export snapshot={snapshot} assets={assets} close={() => popup()} />
              )}
              {modal === "verify" && snapshot && <Verify snapshot={snapshot} close={() => popup()} />}
              {modal === "compare" && snapshot && (
                <Compare
                  value={snapshot.study}
                  saved={saved}
                  busy={busy}
                  error={actionError}
                  close={() => popup()}
                  compare={(x) =>
                    void action(async () => {
                      const alt = await calculate(x)
                      if (
                        alt.result.fingerprint !== snapshot.result.fingerprint ||
                        alt.result.curve.some((p, i) => snapshot.result.curve[i]?.day !== p.day) ||
                        alt.result.sessions !== snapshot.result.sessions
                      )
                        throw new Error("两份结果使用了不同交易日或行情版本")
                      alternative(alt)
                      popup()
                    }, true)
                  }
                />
              )}
            </>
          )}
        </div>
      </div>
      {catalog && edition && (openedBasket || multi) && (
        <div hidden={!multi}>
          <Baskets
            visible={visible && multi}
            switcher={switcher}
            assets={assets}
            catalog={catalog.assets}
            edition={edition}
            rules={saved}
            sources={() => popup("data")}
            joining={inbound ?? joining}
            clear={() => {
              propose(undefined)
              if (inbound) close()
            }}
            revisit={basketReview}
          />
        </div>
      )}
      {modal === "data" && catalog && (
        <Versions
          catalog={catalog}
          job={job}
          refresh={sync}
          financial={financialSync}
          close={() => popup()}
          error={actionError}
        />
      )}
    </>
  )
}
