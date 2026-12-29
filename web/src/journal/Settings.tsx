import { AccessSettings } from "../app/AccessSettings"
import { useEffect, useState } from "react"
import {
  ChevronRight,
  Database,
  Download,
  FileClock,
  FileText,
  HardDrive,
  ShieldCheck,
  Target,
} from "lucide-react"
import { api, download, err } from "../core/http"
import { time } from "../core/format"
import { Button, ErrorLine, Modal, useAction, useDesk } from "../ui"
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

export function Settings() {
  const { data, open, refresh } = useDesk()
  const { busy, error, run } = useAction()
  const [done, setDone] = useState(false)
  const s = data.status
  return (
    <Modal title="设置与备份" subtitle={"QuantAgent " + s.version + " · 个人账本"}>
      <div className="stack">
        <section className="panel-surface stack tight">
          <h3 className="row">
            <ShieldCheck />
            本机状态
          </h3>
          <p>{s.model || "本地工具模式，未启用语言模型"}</p>
          <small>
            任务检查 {time(s.last_tick)} · {s.worker && !s.clock_error ? "服务运行中" : "请检查本机服务"}
          </small>
          <small>
            {s.container ? "Docker 本地部署" : "仅监听 127.0.0.1"} ·
            账户通过官方渠道登录，尚未授权持仓直读和自动下单。
          </small>
          {!s.preview && <AccessSettings />}
        </section>
        <Appearance />
        <div className="stack tight">
          <h3 className="row">
            <Database />
            账本与备份
          </h3>
          <p className="small selectable">{s.directory}</p>
          <p className="small">
            SQLite 备份包含账户、持仓、流水、调仓计划、策略与组合参数、研究和个人记录。日线、净值和估值另存于
            history 和 market 目录，恢复后可重新获取。备份文件未单独加密，请保存在私有位置。
          </p>
          <div className="actions">
            <Button
              tone="solid"
              busy={busy}
              onClick={() =>
                void run(async () => {
                  await download("backup", "QuantAgent-" + data.today + ".sqlite3")
                  setDone(true)
                  await refresh()
                })
              }
            >
              <HardDrive />
              下载完整备份
            </Button>
            <Button
              disabled={busy}
              onClick={() => void run(() => download("export", "流水-" + data.today + ".csv"))}
            >
              <Download />
              导出流水
            </Button>
          </div>
          <small>
            {done
              ? "已生成备份，请确认文件保存完成。"
              : s.backup
                ? "最近生成 " + time(s.backup)
                : "还没有从工作台生成过备份。"}
          </small>
          <ErrorLine error={error} />
        </div>
        <div className="stack tight settings-list">
          <Button onClick={() => open({ name: "policy" })}>
            <Target />
            目标与风险提醒
            <ChevronRight />
          </Button>
          <Button onClick={() => open({ name: "import" })}>
            <FileText />
            导入 CSV 数据
            <ChevronRight />
          </Button>
          <Button onClick={() => open({ name: "log" })}>
            <FileClock />
            查看变更记录
            <ChevronRight />
          </Button>
        </div>
      </div>
    </Modal>
  )
}

export function AuditLog() {
  const [events, setEvents] = useState<{ id: number; action: string; ts: string; detail: string }[]>([])
  const [error, setError] = useState("")
  useEffect(() => {
    api<typeof events>("log")
      .then(setEvents)
      .catch((e) => setError(err(e)))
  }, [])
  return (
    <Modal title="变更记录" subtitle="最近 150 次账本及配置变更">
      <ErrorLine error={error} />
      {events.map((x) => (
        <div className="list-row" key={x.id}>
          <strong>{x.action}</strong>
          <small className="grow">#{x.id}</small>
          <span>
            {x.ts.slice(0, 4)}-{time(x.ts)}
          </span>
        </div>
      ))}
    </Modal>
  )
}
