import { useEffect, useState } from "react"
import {
  ArrowRight,
  ChevronDown,
  Copy,
  ExternalLink,
  Landmark,
  LoaderCircle,
  MonitorSmartphone,
} from "lucide-react"
import { api, download, err } from "../core/http"
import { Button, ErrorLine, External, Hint, Modal, useAction, useDesk } from "../ui"

import { brokerage, brokerQuestion } from "./Strategies"

type Clients = Record<string, { name: string; installed: boolean; store: string | null }>
const official = {
  cinda: "https://www.cindasc.com/osoa/views/xdyw/jjyw/rjxz/index.html",
  migration: "https://www.cindasc.com/osoa/views/a/20261027/57710.html",
  agency: "https://www.cib.com.cn/cn/personal/wealth-management/invest/internet-jcj.html",
  cib: "https://personalbank.cib.com.cn/pers/main/login.do",
  gold: "https://mobile.cib.com.cn/netbank/cn/personal/wealth-management/invest/jcj.html",
  jd: "https://passport.jd.com/new/login.aspx?ReturnUrl=https%3A%2F%2Fjr.jd.com%2F",
  jdMobile: "https://m.jr.jd.com/helppage/downApp/",
  ths: "https://quant.10jqka.com.cn/view/help/14",
}
export function Login({ id }: { id: number }) {
  const { data, open } = useDesk()
  const [list, setList] = useState<Clients | null>(null)
  const [message, setMessage] = useState("")
  const { run, busy, error, setError } = useAction()
  const provider = data.checks[id]?.provider ?? data.portfolio.accounts.find((a) => a.id === id)?.provider
  const bank = provider === "cib",
    cinda = provider === "cinda",
    guojin = provider === "guojin"
  const localClients = !bank && data.status.client_handoff
  const name = data.portfolio.accounts.find((a) => a.id === id)?.name
  const query = bank
    ? "请问京东黄金兴业银行产品是否向个人提供官方持仓、可赎回克数、双向报价、买卖和成交回报接口？是否允许第三方应用按月自动操作？请提供正式文档、授权及撤销方式、交易步长、最低金额和费用标准。"
    : brokerQuestion
  useEffect(() => {
    if (!localClients) return
    let live = true
    api<Clients>("clients")
      .then((x) => {
        if (live) setList(x)
      })
      .catch((e) => {
        if (live) setError(err(e))
      })
    return () => {
      live = false
    }
  }, [localClients, setError])
  function launch(key: string) {
    void run(async () => {
      await api("clients/" + key, {})
      setMessage("已请求打开" + list![key].name + "。请在官方客户端完成验证，并确认账户。")
    })
  }
  const appIds = guojin ? ["guojin"] : cinda ? ["mac", "mac_direct", "ths"] : ["ths"]
  return (
    <Modal title={"登录" + name} subtitle="请在机构的官方页面或 App 内完成身份验证">
      <div className="stack">
        <Hint>
          工作台不接收密码、验证码或登录凭据。
          {bank ? "登录京东账号后，仍需在京东金融核对黄金产品和合作银行。" : "请选择资金账户对应的券商。"}
          登录后不会自动授权读取或交易。
        </Hint>
        {bank && (
          <div className="login-grid">
            <External className="button solid" href={official.jd}>
              登录京东账号
            </External>
            <External className="button" href={official.cib}>
              兴业个人网银
            </External>
          </div>
        )}
        {localClients && (
          <section className="panel-surface stack">
            <h3 className="row">
              <MonitorSmartphone />
              本机可用的官方终端
            </h3>
            {list ? (
              <div className="client-list">
                {appIds.map((k) =>
                  list[k]?.installed ? (
                    <button
                      type="button"
                      key={k}
                      className="client"
                      disabled={busy}
                      onClick={() => launch(k)}
                    >
                      <ExternalLink />
                      <strong>{list[k].name}</strong>
                      <span>
                        打开 <ArrowRight />
                      </span>
                    </button>
                  ) : null,
                )}
                {!appIds.some((k) => list[k]?.installed) && (
                  <p className="small">没有找到已安装的终端。也可直接在手机或其他电脑上登录。</p>
                )}
                <div className="row wrapline">
                  {appIds
                    .filter((k) => !list[k]?.installed && list[k]?.store)
                    .map((k) => (
                      <External key={k} href={list[k].store!}>
                        {list[k].name}
                      </External>
                    ))}
                </div>
              </div>
            ) : (
              !error && <LoaderCircle className="spin" />
            )}
          </section>
        )}
        <div className="stack tight">
          <h3 className="row">
            <Landmark />
            核对账户
          </h3>
          <p>
            {bank
              ? "京东金融 → 黄金 → 我的持仓，核对产品页的兴业银行、持有克数、可赎回克数和双向价格。兴业网银的积存金可能与京东渠道不同，请按实际合同确认。"
              : guojin
                ? "在国金证券官方终端登录并核对持仓和可用资金。在 App 权限开通处核实 PTrade 或标准 QMT 的模拟与实盘权限。"
                : cinda
                  ? "在开户券商的官方终端查看持仓和可用资金。使用同花顺时，打开「交易」并按资金账户的实际开户主体选择券商。"
                  : "打开同花顺的「交易」页，选择资金账户对应的券商，登录后核对持仓和可用资金。"}
          </p>
          {!bank && !localClients && (
            <p className="small">可在另一台设备登录。导出持仓表后回到这里，先预览差异，再确认记录。</p>
          )}
          <div className="row wrapline">
            {cinda && <External href={official.cinda}>券商软件下载</External>}
            {guojin && <External href={brokerage.software}>国金软件下载</External>}
            {bank ? (
              <>
                <External href={official.gold}>兴业积存金说明</External>
                <External href={official.jdMobile}>京东金融官方渠道</External>
              </>
            ) : guojin ? (
              <External href={brokerage.customer}>国金客服 95310</External>
            ) : (
              <External href={official.ths}>同花顺实盘说明</External>
            )}
          </div>
        </div>
        <details>
          <summary>
            自动读取与实盘权限 <ChevronDown />
          </summary>
          <div className="stack tight">
            {cinda && (
              <p>
                原信达客户分批迁移，实际开户主体与权限请在 App 内确认。
                <External href={official.migration}>客户迁移公告与统一客服 95532</External>
              </p>
            )}
            {bank && (
              <p>
                兴业披露的接口面向合作平台，个人接入权限尚未核实。
                <External href={official.agency}>银行代销名单与京东客服 95118</External>
              </p>
            )}
            {!bank && (
              <Button tone="link" onClick={() => open({ name: "brokers" })}>
                查看 10 万元券商与场内品种核查
              </Button>
            )}
            {!bank && !guojin && (
              <div className="stack tight">
                <p>
                  已由券商开通 Windows MiniQMT
                  的普通证券账户，可在已登录的终端电脑上只读导出当日持仓表。此工具不能用于普通同花顺登录。尚未经你的实盘账户验证。
                </p>
                <small>
                  使用券商授权的 Python 环境，运行 python qmt_statement.py "终端的 userdata_mini
                  目录"。选择账户后输入别名“{name}
                  ”。回到核对持仓，选择“读持仓表”。文件含私人持仓，请妥善保管。
                </small>
                <Button
                  tone="soft"
                  onClick={() => void run(() => download("qmt-statement", "qmt_statement.py"))}
                >
                  下载 MiniQMT 只读导出脚本
                </Button>
              </div>
            )}
            <p>尚未核实此账户支持第三方自动交易。可向机构核实以下问题。</p>
            <p className="small selectable">{query}</p>
            <Button
              tone="quiet"
              onClick={() =>
                void run(async () => {
                  await navigator.clipboard.writeText(query)
                  setMessage("已复制权限咨询内容。")
                })
              }
            >
              <Copy />
              复制咨询内容
            </Button>
          </div>
        </details>
        {message && (
          <div role="status" className="small">
            {message}
          </div>
        )}
        <ErrorLine error={error} />
        {data.checks[id] ? (
          <Button tone="solid" onClick={() => open({ name: "statement", account: id })}>
            去核对持仓
            <ArrowRight />
          </Button>
        ) : (
          <Button tone="solid" onClick={() => open({ name: "templates" })}>
            新建计划
            <ArrowRight />
          </Button>
        )}
      </div>
    </Modal>
  )
}
