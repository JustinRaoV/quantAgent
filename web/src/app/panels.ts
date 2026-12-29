import type { BucketKey, Config, Entry, Month, Note, Order, Query } from "../data"
import type { Benchmark } from "../markets/References"
import type { Study } from "../equity/model"

export type PlanDialog =
  | { name: "library" | "templates" | "brokers" | "lots" | "quick" | "reviewMonth" }
  | { name: "plan"; draft?: Config }
  | { name: "month"; item: Month }
  | { name: "login" | "statement"; account: number }
  | { name: "bucket"; key: BucketKey }

export type LedgerDialog =
  | { name: "newAsset" | "import" }
  | { name: "newAccount"; attach?: boolean }
  | { name: "rename"; account: number }
  | { name: "quote"; symbol: string }
  | {
      name: "entry"
      initialKind?: "open" | "deposit"
      order?: Order
      link?: { strategy_id: string; month: string; revision: string }
      account?: number
      symbol?: string
    }
  | { name: "void"; entry: Entry }

export type SettingsSection = "general" | "backup" | "space"

export type JournalDialog =
  | { name: "alerts" | "policy" | "log" }
  | { name: "settings"; section?: SettingsSection }
  | { name: "note"; run?: string; symbol?: string; content?: string; kind?: string }
  | { name: "reviewNote"; note: Note }

export type ResearchDialog = { name: "task" | "scenario" }

export type Dialog =
  PlanDialog | LedgerDialog | JournalDialog | ResearchDialog | { name: "references"; reference?: Benchmark }

// Only the strategy workspace can consume these requests. It owns its unsaved draft.
export type Panel =
  | Dialog
  | { name: "revisit"; fromMarket?: boolean; direct?: boolean; experiment: NonNullable<Query["experiment"]> }
  | {
      name: "equitySeed"
      symbols: string[]
      direct?: boolean
      costs?: { etf_fee_bps: string; etf_min_fee: string }
    }
  | { name: "allocationJoin"; study: Study }
