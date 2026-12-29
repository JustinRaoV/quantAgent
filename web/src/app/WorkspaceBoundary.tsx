import { Component, Suspense, type ReactNode } from "react"
import { LoaderCircle, RefreshCw } from "lucide-react"
import { Button, Empty, Modal } from "../ui"

type Props = { label: string; dialog?: boolean; children: ReactNode }

// Loading an old tab after an upgrade can fail on any chunk. Keep sibling
// workspaces and their unsaved drafts mounted. Never repeat a failed action.
export class WorkspaceBoundary extends Component<Props> {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    const { label, children, dialog } = this.props
    if (!this.state.failed) {
      return (
        <Suspense
          fallback={
            <div className="workspace-loading" role="status">
              <LoaderCircle className="spin" />
              正在打开{label}…
            </div>
          }
        >
          {children}
        </Suspense>
      )
    }
    const message = (
      <div role="alert" className={dialog ? undefined : "card"}>
        <Empty
          title={label + "未能正常显示"}
          action={
            <Button tone="solid" onClick={() => location.reload()}>
              <RefreshCw />
              重新载入工作台
            </Button>
          }
        >
          请检查本机服务是否运行。若刚更新版本，请先保存其他页面的草稿，再重新载入。提交过的记录请先核对，避免重复录入。
        </Empty>
      </div>
    )
    return dialog ? <Modal title="打开窗口失败">{message}</Modal> : message
  }
}
