import Cocoa
import WebKit

@MainActor
@main
final class Workbench: NSObject, NSApplicationDelegate, NSMenuItemValidation {
  let server = LocalServer()
  var desks: [DeskWindow] = []
  private var loading: NSWindow?
  private var quitting = false
  #if QA_SMOKE || QA_PREVIEW
    let store = WKWebsiteDataStore.nonPersistent()
  #else
    let store =
      LocalServer.separateBook ? WKWebsiteDataStore.nonPersistent() : WKWebsiteDataStore.default()
  #endif

  static func main() {
    let app = NSApplication.shared
    let delegate = Workbench()
    app.delegate = delegate
    #if QA_SMOKE
      app.setActivationPolicy(.prohibited)
    #else
      app.setActivationPolicy(.regular)
    #endif
    withExtendedLifetime(delegate) { app.run() }
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    buildMenu()
    #if !QA_SMOKE
      let splash = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 340, height: 130),
        styleMask: [.titled], backing: .buffered, defer: false)
      splash.isReleasedWhenClosed = false
      splash.title = "QuantAgent"
      let progress = NSProgressIndicator()
      progress.style = .spinning
      progress.startAnimation(nil)
      let status = NSTextField(labelWithString: "正在打开本机工作台…")
      status.font = .systemFont(ofSize: 14, weight: .medium)
      let stack = NSStackView(views: [progress, status])
      stack.alignment = .centerY
      stack.spacing = 14
      stack.translatesAutoresizingMaskIntoConstraints = false
      let content = splash.contentView!
      content.addSubview(stack)
      NSLayoutConstraint.activate([
        stack.centerXAnchor.constraint(equalTo: content.centerXAnchor),
        stack.centerYAnchor.constraint(equalTo: content.centerYAnchor),
      ])
      splash.center()
      splash.makeKeyAndOrderFront(nil)
      loading = splash
      NSApp.activate()
    #endif
    server.onReady = { [weak self] _ in
      guard let self, !quitting else { return }
      loading?.close()
      loading = nil
      newWindow()
      #if QA_SMOKE
        Task { await self.smokeCheck() }
      #endif
    }
    server.onFailure = { [weak self] in self?.failed() }
    do { try server.start() } catch { failed() }
  }

  private func failed() {
    guard !quitting else { return }
    #if QA_SMOKE
      print("local service unavailable")
      server.stop()
      exit(1)
    #else
      let alert = NSAlert()
      alert.messageText = "本机工作台暂时不可用"
      alert.informativeText = "请检查项目目录、启动依赖和端口。可在项目目录运行 ./start 查看诊断。"
      alert.runModal()
      NSApp.terminate(nil)
    #endif
  }

  @objc func newWindow() { openWindow(page: nil) }

  @objc func newTab() {
    openWindow(page: nil, nextTo: current)
  }
  private func openWindow(
    page: String?, symbol: String? = nil, nextTo origin: DeskWindow? = nil, background: Bool = false
  ) {
    guard let session = server.session, !quitting else { return }
    let desk = DeskWindow(
      session: session, store: store, first: desks.isEmpty, page: page, symbol: symbol)
    desk.openWorkspace = { [weak self] page in self?.openWindow(page: page) }
    desk.openSymbol = { [weak self, weak desk] id, action in
      self?.openWindow(
        page: "markets", symbol: id, nextTo: action == "window" ? nil : desk,
        background: action == "tab")
    }
    desks.append(desk)
    desk.onClose = { [weak self, weak desk] in self?.desks.removeAll { $0 === desk } }
    if let window = origin?.window, let tab = desk.window {
      window.addTabbedWindow(tab, ordered: .above)
    }
    #if !QA_SMOKE
      if !background {
        desk.showWindow(nil)
        desk.window?.makeFirstResponder(desk.web)
      } else {
        origin?.window?.makeKeyAndOrderFront(nil)
      }
    #endif
  }

  func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool
  {
    if let desk = desks.last {
      if !flag { desk.showWindow(nil) }
    } else {
      newWindow()
    }
    return true
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    guard !quitting else { return .terminateLater }
    quitting = true
    let open = desks
    func check(_ i: Int) {
      if i == open.count {
        sender.reply(toApplicationShouldTerminate: true)
        return
      }
      open[i].hasEdits { [weak self] dirty in
        if !dirty {
          check(i + 1)
          return
        }
        let leave = DeskWindow.confirmLeaving(quit: true)
        if !leave { self?.quitting = false }
        sender.reply(toApplicationShouldTerminate: leave)
      }
    }
    DispatchQueue.main.async { check(0) }
    return .terminateLater
  }

  func applicationWillTerminate(_ notification: Notification) { server.stop() }

  private var current: DeskWindow? {
    if NSApp.keyWindow?.windowController is ChartWindow { return nil }
    return (NSApp.keyWindow?.windowController as? DeskWindow)
      ?? (NSApp.mainWindow?.windowController as? DeskWindow) ?? desks.last
  }
  func validateMenuItem(_ item: NSMenuItem) -> Bool {
    guard !quitting, server.session != nil else { return false }
    if item.action == #selector(newWindow) { return true }
    guard let desk = current, desk.window?.attachedSheet == nil else { return false }
    switch item.action {
    case #selector(saveStudy), #selector(studyFile):
      return !desk.workspace.blocked && desk.workspace.activeMode == "studies"
    case #selector(source): return !desk.workspace.activeMode.isEmpty && !desk.workspace.blocked
    case #selector(focusSource): return !desk.workspace.blocked
    case #selector(back): return !desk.workspace.blocked && desk.web.canGoBack
    case #selector(forward): return !desk.workspace.blocked && desk.web.canGoForward
    case #selector(zoom(_:)):
      return item.tag == 0 || (item.tag > 0 ? desk.web.pageZoom < 2 : desk.web.pageZoom > 0.7)
    case #selector(command(_:)):
      if item.tag < 8 {
        item.state = desk.workspace.page == item.tag ? .on : .off
      }
      return true
    default: return true
    }
  }
  @objc private func studyFile() { current?.send("file") }
  @objc private func saveStudy() { current?.send("save") }
  @objc private func source() { current?.workspace.toggleSource() }
  @objc private func focusSource() { current?.workspace.focusList() }
  @objc private func command(_ sender: NSMenuItem) { current?.performCommand(sender.tag) }
  @objc private func zoom(_ sender: NSMenuItem) {
    guard let web = current?.web else { return }
    web.pageZoom = sender.tag == 0 ? 1 : min(2, max(0.7, web.pageZoom + CGFloat(sender.tag) * 0.1))
  }
  @objc private func back() { if current?.web.canGoBack == true { current?.web.goBack() } }
  @objc private func forward() { if current?.web.canGoForward == true { current?.web.goForward() } }

  private func buildMenu() {
    let bar = NSMenu()
    func group(_ title: String) -> NSMenu {
      let item = bar.addItem(withTitle: title, action: nil, keyEquivalent: "")
      let menu = NSMenu(title: title)
      item.submenu = menu
      return menu
    }
    let app = group("QuantAgent")
    app.addItem(
      withTitle: "关于 QuantAgent", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)),
      keyEquivalent: "")
    app.addItem(withTitle: "设置与备份…", action: #selector(command(_:)), keyEquivalent: ",").tag = 8
    app.addItem(.separator())
    app.addItem(
      withTitle: "隐藏 QuantAgent", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
    app.addItem(
      withTitle: "退出 QuantAgent", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q"
    )
    let file = group("文件")
    file.addItem(withTitle: "新建工作台窗口", action: #selector(newWindow), keyEquivalent: "n")
    file.addItem(withTitle: "新建标签页", action: #selector(newTab), keyEquivalent: "t")
    file.addItem(withTitle: "导入或导出策略参数…", action: #selector(studyFile), keyEquivalent: "o")
    file.addItem(withTitle: "保存策略或组合…", action: #selector(saveStudy), keyEquivalent: "s")
    file.addItem(
      withTitle: "关闭窗口", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")
    let edit = group("编辑")
    for (name, selector, key) in [
      ("撤销", "undo:", "z"), ("重做", "redo:", "Z"), ("剪切", "cut:", "x"),
      ("复制", "copy:", "c"), ("粘贴", "paste:", "v"), ("全选", "selectAll:", "a"),
    ] {
      edit.addItem(withTitle: name, action: NSSelectorFromString(selector), keyEquivalent: key)
    }
    let view = group("显示")
    view.addItem(withTitle: "显示或隐藏边栏", action: #selector(source), keyEquivalent: "s")
      .keyEquivalentModifierMask = [.command, .control]
    view.addItem(withTitle: "搜索列表", action: #selector(focusSource), keyEquivalent: "f")
      .keyEquivalentModifierMask = [.command, .option]
    view.addItem(.separator())
    for (name, key, value) in [("放大", "=", 1), ("缩小", "-", -1), ("实际大小", "0", 0)] {
      view.addItem(withTitle: name, action: #selector(zoom(_:)), keyEquivalent: key).tag = value
    }
    view.addItem(
      withTitle: "切换全屏", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f"
    ).keyEquivalentModifierMask = [.control, .command]
    let go = group("前往")
    go.addItem(withTitle: "后退", action: #selector(back), keyEquivalent: "[")
    go.addItem(withTitle: "前进", action: #selector(forward), keyEquivalent: "]")
    let find = go.addItem(withTitle: "搜索与快速前往…", action: #selector(command(_:)), keyEquivalent: "k")
    find.keyEquivalentModifierMask = [.command, .shift]
    find.tag = 9
    go.addItem(.separator())
    for (i, title) in Workspace.names.enumerated() {
      go.addItem(withTitle: title, action: #selector(command(_:)), keyEquivalent: String(i + 1))
        .tag = i
    }
    for group in [app, file, view, go] {
      for item in group.items
      where [
        #selector(newWindow), #selector(newTab), #selector(saveStudy), #selector(studyFile),
        #selector(source),
        #selector(focusSource),
        #selector(command(_:)), #selector(back), #selector(forward),
        #selector(zoom(_:)),
      ].contains(item.action) {
        item.target = self
      }
    }
    let windows = group("窗口")
    windows.addItem(
      withTitle: "最小化", action: #selector(NSWindow.performMiniaturize(_:)), keyEquivalent: "m")
    windows.addItem(withTitle: "缩放", action: #selector(NSWindow.performZoom(_:)), keyEquivalent: "")
    windows.addItem(
      withTitle: "前置所有窗口", action: #selector(NSApplication.arrangeInFront(_:)), keyEquivalent: "")
    windows.addItem(.separator())
    for (title, selector, key) in [
      ("上一标签页", "selectPreviousTab:", "\t"), ("下一标签页", "selectNextTab:", "\t"),
    ] {
      windows.addItem(withTitle: title, action: NSSelectorFromString(selector), keyEquivalent: key)
        .keyEquivalentModifierMask = title.hasPrefix("上") ? [.control, .shift] : [.control]
    }
    NSApp.windowsMenu = windows
    NSApp.mainMenu = bar
  }
}
