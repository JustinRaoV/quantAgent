import { saveBlob } from "./core/http"

type Cell = string | number | null | undefined
export function encode(row: Cell[]) {
  return row
    .map((cell) => {
      const s = cell == null ? "" : String(cell)
      // Spreadsheet imports should treat upstream text as data, including formula-like names.
      const text = /^\s*[+@=\-\t\r]/.test(s) && !/^-\d+(\.\d+)?$/.test(s) ? "'" + s : s
      return '"' + text.replaceAll('"', '""') + '"'
    })
    .join(",")
}
export function saveCsv(rows: string[], filename: string) {
  saveBlob(new Blob(["\uFEFF" + rows.join("\r\n")], { type: "text/csv;charset=utf-8" }), filename)
}
