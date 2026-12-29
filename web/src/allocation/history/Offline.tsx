import { useState } from "react"
import { createRoot } from "react-dom/client"
import { Moon, Sun } from "lucide-react"
import "../../theme.css"
import "../../style.css"
import { History } from "./History"
import type { Report } from "./model"
import mark from "../../mark.svg"

const d = JSON.parse(document.getElementById("study")!.textContent!) as Report
function App() {
  const [dark, theme] = useState(false)
  return (
    <div className="cy-standalone">
      <header>
        <img src={mark} width="30" height="30" alt="" />
        <b>QuantAgent</b>
        <span>投资研究</span>
        <button
          className="cy-theme"
          aria-label={dark ? "切换至浅色" : "切换至深色"}
          onClick={() => {
            document.documentElement.dataset.theme = dark ? "light" : "dark"
            theme(!dark)
          }}
        >
          {dark ? <Sun /> : <Moon />}
        </button>
      </header>
      <main>
        <History d={d} />
      </main>
    </div>
  )
}
createRoot(document.getElementById("root")!).render(<App />)
