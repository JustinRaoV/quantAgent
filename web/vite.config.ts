import { readFileSync } from "node:fs"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [
    {
      name: "font-license",
      buildStart() {
        // A font referenced only from CSS is not covered by Vite's JS license report.
        this.emitFile({
          type: "asset",
          fileName: "assets/inter-license.txt",
          source: readFileSync(new URL("./node_modules/@fontsource-variable/inter/LICENSE", import.meta.url)),
        })
      },
    },
  ],
  build: {
    target: "es2022",
    license: { fileName: "assets/licenses.txt" },
    rolldownOptions: {
      checks: { circularDependency: true },
      onLog(level, log, fallback) {
        // This build runs entirely in the browser. Lucide also labels its
        // icons for React Server Components, which this bundle never emits.
        if (
          log.code === "MODULE_LEVEL_DIRECTIVE" &&
          log.message.includes('"use client"') &&
          log.message.includes("lucide-react/")
        )
          return
        if (log.code === "CIRCULAR_DEPENDENCY") throw new Error(log.message)
        fallback(level, log)
      },
    },
  },
})
