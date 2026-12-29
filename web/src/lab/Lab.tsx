import { readSequence } from "../core/reads"
import { LoaderCircle } from "lucide-react"
import { lazy, Suspense, useEffect, useState } from "react"
import { api, err } from "../core/http"
import type { Query } from "../data"
import type { Study as EquityStudy } from "../equity/model"
import { type StudyLaunch } from "../optimize/model"
import { Button, ErrorLine, useDesk } from "../ui"
import { type Inventory } from "./model"
import { FileDesk, type FileRequest } from "./StudyFile"
import { type View, Workspace } from "./Workspace"
import "./lab.css"
import "./desktop.css"

const Equities = lazy(() => import("../equity/Workspace"))

export function Lab({
  multi,
  visible,
  revisit,
  fromMarket,
  direct,
  costs,
  seed,
  joining,
  launch,
}: Omit<View, "revisit"> & {
  revisit?: Query["experiment"]
  seed?: string[]
  costs?: { etf_fee_bps: string; etf_min_fee: string }
  joining?: EquityStudy
  launch?: StudyLaunch
}) {
  const [inv, setInv] = useState<Inventory>()
  const { navigate } = useDesk()
  const [file, fileRequest] = useState<FileRequest>()
  useEffect(() => {
    if (!visible) fileRequest(undefined)
  }, [visible])
  const [preference, prefer] = useState<string | null>(
    () => new URLSearchParams(location.search).get("engine") || sessionStorage.getItem("qa-lab-mode"),
  )
  const [opened, show] = useState(false)
  const imported =
    seed || joining ? "stocks" : revisit ? ("parts" in revisit.study ? "etf" : "stocks") : undefined
  const factorMode = (imported ?? preference) === "factors"
  const optimization = (imported ?? preference) === "optimize"
  const factors = !multi && factorMode
  const mixed =
    optimization ||
    factorMode ||
    (imported ?? preference) === "stocks" ||
    (!(imported ?? preference) && !!inv?.equity_ready && !inv.series.length && !inv.studies.length)
  useEffect(() => {
    if (visible && imported) choose(imported)
  }, [imported, visible])
  useEffect(() => {
    if (mixed) show(true)
  }, [mixed])
  function choose(value: string) {
    prefer(value)
    sessionStorage.setItem("qa-lab-mode", value)
    const url = new URL(location.href)
    url.searchParams.set("engine", value)
    history.replaceState(history.state, "", url)
    window.scrollTo(0, 0)
  }
  useEffect(() => {
    if (launch) choose("optimize")
  }, [launch])
  const switcher = (
    <div className="segments engine-switch" role="group" aria-label="回测类型">
      <button aria-pressed={!mixed} onClick={() => choose("etf")}>
        ETF 规则
      </button>
      <button aria-pressed={mixed && !factors && (!optimization || multi)} onClick={() => choose("stocks")}>
        股票与 ETF
      </button>
      {!multi && (
        <button aria-pressed={factors} onClick={() => choose("factors")}>
          因子研究
        </button>
      )}
      {!multi && (
        <button aria-pressed={optimization} onClick={() => choose("optimize")}>
          策略优化
        </button>
      )}
    </div>
  )
  const [error, setError] = useState("")
  const [checked, check] = useState<Query["experiment"]>()
  const incoming = direct && fromMarket ? revisit : undefined
  const [reads] = useState(readSequence)
  const commit = (value: Inventory) => {
    reads.invalidate()
    setInv(value)
  }
  useEffect(() => {
    function refresh() {
      const current = reads.begin()
      void api<Inventory>("lab")
        .then((s) => {
          if (current()) {
            setInv(s)
            check(incoming)
            setError("")
          }
        })
        .catch((e) => {
          if (current()) setError(err(e))
        })
    }
    if (!visible) return
    refresh()
    window.addEventListener("focus", refresh)
    return () => {
      reads.invalidate()
      window.removeEventListener("focus", refresh)
    }
  }, [visible, incoming, reads])
  if (!inv)
    return (
      <div className="lab-loading">
        <h1>{multi ? "策略组合" : "策略工作台"}</h1>
        {error ? (
          <>
            <ErrorLine error={error} />
            <Button onClick={() => location.reload()}>重新加载</Button>
          </>
        ) : (
          <LoaderCircle className="spin" aria-label="正在读取策略" />
        )}
      </div>
    )
  return (
    <FileDesk.Provider
      value={{
        request: file,
        set: fileRequest,
        move: (v) => {
          const multi = v.target === "portfolio" || v.target === "basket"
          navigate(multi ? "策略组合" : "策略工作台")
          choose(v.target === "mixed" || v.target === "basket" ? "stocks" : "etf")
          fileRequest(v)
        },
        mixedReady: !!inv.equity_ready,
      }}
    >
      {(opened || mixed) && (
        <div
          hidden={!mixed}
          className={multi || (!factors && !optimization) ? "simulation-frame" : undefined}
        >
          <Suspense fallback={<LoaderCircle className="spin" aria-label="加载股票与 ETF" />}>
            <Equities
              launch={launch}
              research={factors}
              optimizing={optimization && !multi}
              changeMode={choose}
              visible={visible && mixed}
              multi={multi}
              seed={seed}
              costs={costs}
              direct={direct}
              inbound={joining}
              basketReview={
                revisit && "sleeves" in revisit.study
                  ? { study: revisit.study, fingerprints: revisit.fingerprints }
                  : undefined
              }
              revisit={
                revisit && "fixed" in revisit.study
                  ? { study: revisit.study, fingerprints: revisit.fingerprints }
                  : undefined
              }
              switcher={switcher}
            />
          </Suspense>
        </div>
      )}
      <div hidden={mixed} className="simulation-frame">
        <Workspace
          fromMarket={fromMarket}
          direct={direct}
          pending={!!incoming && checked !== incoming && !error}
          multi={multi}
          visible={visible && !mixed}
          switcher={switcher}
          revisit={
            revisit && "parts" in revisit.study
              ? { study: revisit.study, fingerprints: revisit.fingerprints }
              : undefined
          }
          inv={inv}
          onInventory={commit}
        />
      </div>
    </FileDesk.Provider>
  )
}
