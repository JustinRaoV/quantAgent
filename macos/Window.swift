import Cocoa
import WebKit

@MainActor
final class DeskWindow: NSWindowController, NSWindowDelegate {
  let session: LocalSession
  let web: WKWebView
  let workspace = Workspace()
  var openSymbol: ((String, String) -> Void)?
  var exports = [ObjectIdentifier: (URL, URL)]()
  var onClose: (() -> Void)?
  var openWorkspace: ((String) -> Void)?
  private var observing: NSKeyValueObservation?
  private var pageColor: NSKeyValueObservation?
  private var systemAppearance: NSKeyValueObservation?
  private var checking = false

  init(
    session: LocalSession, store: WKWebsiteDataStore, first: Bool, page: String?,
    symbol: String? = nil
  ) {
    self.session = session
    let config = WKWebViewConfiguration()
    config.websiteDataStore = store
    config.applicationNameForUserAgent = "QuantAgentMac/2"
    web = WKWebView(frame: .zero, configuration: config)
    let visible = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1400, height: 900)
    let size = NSSize(
      width: min(1600, visible.width * 0.97), height: min(1080, visible.height * 0.90))
    let w = NSWindow(
      contentRect: NSRect(origin: .zero, size: size),
      styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
      backing: .buffered, defer: false)
    super.init(window: w)
    w.title = "QuantAgent"
    w.isReleasedWhenClosed = false
    w.isRestorable = false
    w.contentMinSize = NSSize(width: 645, height: 470)
    w.tabbingMode = .preferred
    w.tabbingIdentifier = "QuantAgent.Desk"
    w.center()
    #if !QA_SMOKE
      if first {
        if store.isPersistent { w.setFrameAutosaveName("QuantAgent Desk") }
      } else if let old = NSApp.keyWindow {
        var next = old.frame.offsetBy(dx: 24, dy: -24)
        next.origin.x = min(next.origin.x, visible.maxX - next.width)
        next.origin.y = max(next.origin.y, visible.minY)
        w.setFrame(next, display: false)
      }
    #endif
    workspace.install(in: self)
    w.delegate = self
    web.allowsBackForwardNavigationGestures = true
    web.allowsMagnification = true
    web.uiDelegate = self
    web.navigationDelegate = self
    observing = web.observe(\.title, options: [.new]) { [weak w] web, _ in
      if let title = web.title, !title.isEmpty { w?.title = title }
    }
    // Keep the content's media query attached to the system even when the
    // user explicitly sets a different appearance for the title bar.
    systemAppearance = NSApp.observe(\.effectiveAppearance, options: [.initial, .new]) {
      [weak web] app, _ in
      web?.appearance = app.effectiveAppearance
    }
    pageColor = web.observe(\.themeColor, options: [.new]) { [weak w] view, _ in
      guard let color = view.themeColor?.usingColorSpace(.sRGB), let w else { return }
      w.titlebarAppearsTransparent = true
      w.backgroundColor = color
      view.underPageBackgroundColor = color
      w.appearance = NSAppearance(named: color.brightnessComponent < 0.5 ? .darkAqua : .aqua)
    }
    var options = page.map { [URLQueryItem(name: "view", value: $0)] } ?? []
    if let symbol { options.append(URLQueryItem(name: "symbol", value: symbol)) }
    let address = options.isEmpty ? session.url : session.url.appending(queryItems: options)
    web.load(URLRequest(url: address, cachePolicy: .reloadIgnoringLocalCacheData))
  }

  required init?(coder: NSCoder) { fatalError() }

  func problem(_ message: String) {
    #if QA_SMOKE
      print("UI error", message)
    #else
      guard let window else { return }
      let alert = NSAlert()
      alert.messageText = message
      alert.beginSheetModal(for: window)
    #endif
  }

  func performCommand(_ number: Int) {
    guard !workspace.blocked, (0...9).contains(number), let url = web.url, session.allows(url)
    else { return }
    web.evaluateJavaScript("dispatchEvent(new CustomEvent('qa:desktop', {detail:\(number)}))")
  }

  func send(_ action: String, _ value: String = "") {
    guard !workspace.blocked, let url = web.url, session.allows(url) else { return }
    // WKWebView binds values as data. Names, stock codes and search text
    // must never be interpolated into an executable JavaScript string.
    web.callAsyncJavaScript(
      "dispatchEvent(new CustomEvent('qa:action',{detail:{action,value}}))",
      arguments: ["action": action, "value": value], in: nil, in: .page, completionHandler: nil)
  }

  func hasEdits(_ result: @escaping (Bool) -> Void) {
    if !exports.isEmpty || window?.attachedSheet != nil {
      result(true)
      return
    }
    web.evaluateJavaScript(
      """
      !!document.querySelector("dialog[open] form") ||
      !dispatchEvent(new Event("beforeunload", {cancelable:true}))
      """
    ) { value, error in
      result((value as? Bool) ?? (error != nil))
    }
  }

  func windowDidResize(_ notification: Notification) { workspace.fitSidebar() }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if checking { return false }
    checking = true
    hasEdits { [weak self] dirty in
      guard let self else { return }
      checking = false
      if !dirty || Self.confirmLeaving(quit: false) { sender.close() }
    }
    return false
  }

  func windowWillClose(_ notification: Notification) {
    observing = nil
    pageColor = nil
    systemAppearance = nil
    workspace.detach()
    web.stopLoading()
    for (stage, _) in exports.values { try? FileManager.default.removeItem(at: stage) }
    exports.removeAll()
    onClose?()
  }

  static func confirmLeaving(quit: Bool) -> Bool {
    let alert = NSAlert()
    alert.messageText = quit ? "退出所有工作台窗口？" : "关闭当前工作台窗口？"
    alert.informativeText = "窗口中可能还有未保存的输入或进行中的导出。关闭后将丢失未完成的内容。"
    alert.addButton(withTitle: "继续使用")
    alert.addButton(withTitle: quit ? "退出" : "关闭窗口")
    return alert.runModal() == .alertSecondButtonReturn
  }
}
