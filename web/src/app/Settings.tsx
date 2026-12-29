import { useState } from "react"
import { Database, FileClock, HardDrive, ShieldCheck, SlidersHorizontal, Target } from "lucide-react"
import { time } from "../core/format"
import { Modal, useDesk } from "../ui"
import { AccessSettings } from "./AccessSettings"
import { Backups } from "./Backups"
import { Space } from "./Space"
import { startOptions, startPreference, setStart } from "./views"
import type { SettingsSection } from "./panels"
import "./settings.css"
import {
  currentDensity,
  currentRise,
  setDensity,
  setRise,
  setTheme,
  useTheme,
  type Density,
  type Rise,
} from "../theme"

function Appearance() {
  const mode = useTheme()
  return (
    <section className="preferences" aria-labelledby="appearance-title">
      <h3 id="appearance-title">外观</h3>
      <div className="theme-choices" role="group" aria-label="工作台外观">
        {(
          [
            ["light", "浅色"],
            ["dark", "深色"],
            ["system", "跟随系统"],
          ] as const
        ).map(([key, label]) => (
          <button type="button" key={key} aria-pressed={mode === key} onClick={() => setTheme(key)}>
            <span className={"theme-sample " + key} aria-hidden="true">
              <i />
              <i />
            </span>
            {label}
          </button>
        ))}
      </div>
      <label className="row">
        打开首页时
        <select defaultValue={startPreference()} onChange={(e) => setStart(e.target.value)}>
          {startOptions.map(([value, name]) => (
            <option key={value} value={value}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label className="row">
        涨跌配色
        <select defaultValue={currentRise()} onChange={(e) => setRise(e.target.value as Rise)}>
          <option value="red">红涨绿跌</option>
          <option value="green">绿涨红跌</option>
        </select>
      </label>
      <label className="row">
        表格密度
        <select defaultValue={currentDensity()} onChange={(e) => setDensity(e.target.value as Density)}>
          <option value="regular">标准</option>
          <option value="compact">紧凑</option>
        </select>
      </label>
    </section>
  )
}

function General() {
  const {
    data: { status: s },
  } = useDesk()
  return (
    <div className="settings-content">
      <Appearance />
      <section className="settings-access stack tight">
        <div className="row spread">
          <h3 className="row">
            <ShieldCheck aria-hidden />
            本机访问
          </h3>
          <small>{s.worker && !s.clock_error ? "服务运行中" : "请检查本机服务"}</small>
        </div>
        {!s.preview ? <AccessSettings /> : <p>在临时账本中预览，不会保存个人资料。</p>}
        <details className="settings-path">
          <summary>服务与数据边界</summary>
          <p>
            {s.container ? "Docker 本地部署" : "仅监听 127.0.0.1"} · 任务检查 {time(s.last_tick)}
          </p>
          <p>{s.model ? "使用已配置的本机模型 " + s.model : "只使用本地规则与计算工具，不下载模型。"}</p>
          <p>通过官方渠道登录账户。工作台没有持仓直读或自动下单权限。</p>
        </details>
      </section>
    </div>
  )
}
const sections = [
  ["general", "通用", SlidersHorizontal],
  ["backup", "备份与迁移", Database],
  ["space", "存储空间", HardDrive],
] as const

export function Settings({ initial = "general" }: { initial?: SettingsSection }) {
  const { data, open } = useDesk()
  const [tab, set] = useState<SettingsSection>(initial)
  return (
    <Modal title="设置与备份" wide subtitle={"QuantAgent " + data.status.version + " · 个人工作台"}>
      <div className="settings-layout">
        <nav aria-label="设置页面">
          {sections.map(([id, name, Icon]) => (
            <button key={id} type="button" aria-pressed={tab === id} onClick={() => set(id)}>
              <Icon aria-hidden />
              {name}
            </button>
          ))}
        </nav>
        <div className="settings-shortcuts">
          <button type="button" onClick={() => open({ name: "policy" })}>
            <Target aria-hidden />
            目标与风险提醒
          </button>
          <button type="button" onClick={() => open({ name: "log" })}>
            <FileClock aria-hidden />
            查看变更记录
          </button>
        </div>
        {tab === "general" ? <General /> : tab === "backup" ? <Backups /> : <Space />}
      </div>
    </Modal>
  )
}
