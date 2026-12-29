import type { LedgerDialog } from "../app/panels"
import { AccountForm } from "./Accounts"
import { AssetForm, QuoteForm } from "./Assets"
import { VoidEntry } from "./Entries"
import { EntryForm } from "./EntryForm"
import { ImportCsv } from "./ImportCsv"

export function LedgerPanel({ panel: p }: { panel: LedgerDialog }) {
  switch (p.name) {
    case "newAccount":
      return <AccountForm attach={p.attach} />
    case "rename":
      return <AccountForm id={p.account} />
    case "newAsset":
      return <AssetForm />
    case "entry":
      return <EntryForm {...p} />
    case "void":
      return <VoidEntry entry={p.entry} />
    case "quote":
      return <QuoteForm symbol={p.symbol} />
    case "import":
      return <ImportCsv />
  }
}
