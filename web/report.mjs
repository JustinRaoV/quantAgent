// Compile the read-only research reader separately. No development server or network is required.
import { build, runnerImport } from "vite"
import react from "@vitejs/plugin-react"
import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"

const cycles = process.argv[3] === "cycles"
const result = await build({
  configFile: false,
  plugins: [react()],
  publicDir: false,
  logLevel: "error",
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    write: false,
    target: "es2022",
    sourcemap: false,
    cssCodeSplit: false,
    lib: {
      entry: cycles ? "src/allocation/history/Offline.tsx" : "src/allocation/Offline.tsx",
      name: "AllocationReport",
      formats: ["iife"],
    },
  },
})
const outputs = (Array.isArray(result) ? result : [result]).flatMap((x) => x.output)
const css = outputs.filter((x) => x.type === "asset" && x.fileName.endsWith(".css"))
const js = outputs.filter((x) => x.type === "chunk")
if (css.length !== 1 || js.length !== 1 || outputs.length !== 2) throw Error("报告必须能够离线使用")
await writeFile(join(process.argv[2], "offline.css"), css[0].source)
await writeFile(join(process.argv[2], "offline.js"), js[0].code)
if (!cycles) {
  // Use the reader's own selection logic for the audit table in the ZIP.
  const { report } = JSON.parse(await readFile(join(process.argv[2], "study", "allocation.json"), "utf8"))
  const {
    module: { walk, selectionTable },
  } = await runnerImport("./src/allocation/selection.ts", { configFile: false })
  const trials = walk(report, "equal.monthly")
  if (trials.length !== 141) throw Error("滚动选取窗口不完整")
  await writeFile(join(process.argv[2], "selection.json"), JSON.stringify(selectionTable(trials)))
}
