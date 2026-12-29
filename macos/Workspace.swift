import Cocoa
import WebKit

// The native split view owns the sidebar and the real window toolbar. Only
// display data crosses from the main frame, never a session or a file path.
@MainActor
final class Workspace: NSObject, WKScriptMessageHandler, NSToolbarDelegate {
  private weak var desk: DeskWindow?
  let split = NSSplitViewController()
  let list = SourceListController()
  private lazy var sidebar = NSSplitViewItem(sidebarWithViewController: list)
  var collapsed: Bool { sidebar.isCollapsed }
  private let toolbar = NSToolbar(identifier: "QuantAgent.Window")
  private var mainSegments: NSSegmentedControl!
  private var history: NSSegmentedControl!
  private var sideButton: NSToolbarItem!
  private var extras: NSMenuToolbarItem!
  private var search: NSToolbarItem!
  private var bell: NSToolbarItem!
  private var backObserver: NSKeyValueObservation?
  private var forwardObserver: NSKeyValueObservation?
  private(set) var page = 0
  private(set) var activeMode = ""
  private var quoteCache = [String: SourceRow]()
  private(set) var charts: [ChartWindow] = []
  private var hiddenModes = Set<String>()
  private var ordinary = ""
  private var dark = false
  private var unread = 0
  private var factors = false
  private var canStudy = false
  private(set) var blocked = false
  private var connected = false
  private var canAct: Bool { connected && !blocked }
  private var narrowOverride = false
  private var fitting = false
  private var compact: Bool {
    // Keep the quote chart readable and both strategy columns available.
    let width = desk?.window?.frame.width ?? 0
    return width < (activeMode == "studies" ? 1410 : 910)
  }

  enum ID {
    static let sidebar = NSToolbarItem.Identifier("qa.sidebar")
    static let history = NSToolbarItem.Identifier("qa.history")
    static let sections = NSToolbarItem.Identifier("qa.sections")
    static let more = NSToolbarItem.Identifier("qa.more")
    static let alerts = NSToolbarItem.Identifier("qa.alerts")
    static let find = NSToolbarItem.Identifier("qa.search")
  }
  static let names = ["行情与估值", "资产配置", "策略工作台", "策略组合", "月度调仓", "账户持仓", "投资研究", "投资记录"]

  func install(in controller: DeskWindow) {
    guard let w = controller.window else { return }
    desk = controller
    let web = controller.web
    web.configuration.userContentController.add(self, name: "workspace")
    let content = NSViewController()
    content.view = NSView(frame: w.contentRect(forFrameRect: w.frame))
    content.view.addSubview(web)
    web.translatesAutoresizingMaskIntoConstraints = false
    let guide = content.view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      web.topAnchor.constraint(equalTo: guide.topAnchor),
      web.bottomAnchor.constraint(equalTo: content.view.bottomAnchor),
      web.leadingAnchor.constraint(equalTo: content.view.leadingAnchor),
      web.trailingAnchor.constraint(equalTo: content.view.trailingAnchor),
    ])
    let detail = NSSplitViewItem(viewController: content)
    detail.minimumThickness = 375
    sidebar.minimumThickness = 250
    sidebar.maximumThickness = 510
    sidebar.preferredThicknessFraction = 0.243
    sidebar.automaticMaximumThickness = 380
    sidebar.canCollapse = true
    sidebar.canCollapseFromWindowResize = false
    sidebar.isCollapsed = true
    sidebar.holdingPriority = .defaultHigh
    split.splitView.isVertical = true
    split.splitView.dividerStyle = .thin
    split.minimumThicknessForInlineSidebars = 628
    split.addSplitViewItem(sidebar)
    split.addSplitViewItem(detail)
    let frame = w.frame
    w.contentViewController = split
    w.setFrame(frame, display: false)
    w.toolbarStyle = .unified
    w.titleVisibility = .hidden
    w.titlebarSeparatorStyle = .automatic
    toolbar.displayMode = .iconOnly
    toolbar.allowsUserCustomization = false
    toolbar.centeredItemIdentifiers = [ID.sections]
    toolbar.delegate = self
    w.toolbar = toolbar
    list.emit = { [weak self] action, id in self?.handle(action, id) }
    backObserver = web.observe(\.canGoBack, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.updateHistory() }
    }
    forwardObserver = web.observe(\.canGoForward, options: [.new]) { [weak self] _, _ in
      Task { @MainActor in self?.updateHistory() }
    }
    render()
  }

  private func clearCharts() {
    for chart in charts { chart.close() }
    charts.removeAll()
  }

  func detach() {
    clearCharts()
    desk?.web.configuration.userContentController.removeScriptMessageHandler(forName: "workspace")
    backObserver = nil
    forwardObserver = nil
    list.emit = nil
    toolbar.delegate = nil
  }

  private func handle(_ action: String, _ id: String) {
    guard canAct, let desk else { return }
    if ["tab", "foreground", "window"].contains(action) {
      guard activeMode == "quotes", !id.isEmpty, list.rows.contains(where: { $0.symbol == id })
      else { return }
      desk.openSymbol?(id, action)
    } else {
      desk.send(action, id)
    }
  }

  func userContentController(
    _ userContentController: WKUserContentController, didReceive message: WKScriptMessage
  ) {
    guard let desk, message.webView === desk.web, message.frameInfo.isMainFrame,
      let url = message.frameInfo.request.url, desk.session.allows(url),
      message.frameInfo.securityOrigin.protocol == "http",
      message.frameInfo.securityOrigin.host == "127.0.0.1",
      message.frameInfo.securityOrigin.port == desk.session.url.port,
      let info = message.body as? [String: Any], let kind = info["kind"] as? String
    else { return }
    let mode = info["mode"] as? String ?? ""
    switch kind {
    case "chart":
      guard connected, let parent = desk.window, let data = ChartSnapshot.read(info) else {
        if connected { desk.problem("图表数据缺失或不一致，请核对当前区间。") }
        return
      }
      let chart = ChartWindow(data, relativeTo: parent, greenUp: list.greenUp, offset: charts.count)
      chart.onClose = { [weak self, weak chart] in self?.charts.removeAll { $0 === chart } }
      charts.append(chart)
      #if !QA_SMOKE
        chart.showWindow(nil)
      #endif
    case "workspace":
      guard let section = info["page"] as? Int, (0..<Self.names.count).contains(section),
        let simple = info["ordinary"] as? String, ["", "overview", "compare"].contains(simple)
      else { return }
      connected = true
      page = section
      if ordinary.isEmpty != simple.isEmpty { showResearchTools(simple.isEmpty) }
      ordinary = simple
      dark = info["dark"] as? Bool == true
      for chart in charts {
        chart.window?.appearance = NSAppearance(named: dark ? .darkAqua : .aqua)
      }
      factors = info["factors"] as? Bool == true
      canStudy = info["showStudies"] as? Bool == true
      unread = max(0, info["unread"] as? Int ?? 0)
      list.greenUp = info["rise"] as? String == "green"
      render()
    case "rows":
      guard ["quotes", "studies"].contains(mode), let entries = info["entries"] as? [[String: Any]],
        entries.count <= 30000
      else { return }
      let rows = entries.compactMap(SourceRow.init)
      guard rows.count == entries.count else { return }
      if mode == "quotes" {
        guard let ids = info["ids"] as? [String], ids.count <= 30000 else { return }
        if info["reset"] as? Bool == true { quoteCache.removeAll() }
        guard quoteCache.count + rows.count <= 30000 else { return }
        for row in rows { quoteCache[row.id] = row }
        let ordered = ids.compactMap { quoteCache[$0] }
        guard ordered.count == ids.count else { return }
        list.apply(rows: ordered, mode: mode)
      } else {
        quoteCache.removeAll()
        list.apply(rows: rows, mode: mode)
      }
      if activeMode != mode {
        activeMode = mode
        narrowOverride = false
        fitSidebar()
        render()
      }
    case "selection":
      guard !mode.isEmpty, activeMode == mode else { return }
      list.apply(selection: info)
      if let id = info["active"] as? String,
        let name = list.rows.first(where: { $0.id == id })?.title
      {
        desk.window?.title = name + " · QuantAgent"
      }
    case "hide":
      guard mode == activeMode else { return }
      if desk.window?.firstResponder === list.table || list.search.currentEditor() != nil {
        desk.window?.makeFirstResponder(desk.web)
      }
      activeMode = ""
      quoteCache.removeAll()
      list.resetSearch()
      sidebar.isCollapsed = true
      render()
    case "sheet":
      blocked = info["open"] as? Bool == true
      render()
    case "lock":
      clearCharts()
      connected = false
      sidebar.isCollapsed = true
      activeMode = ""
      quoteCache.removeAll()
      list.apply(rows: [], mode: "")
      render()
    case "focus": focusList()
    case "toggle": toggleSource()
    case "reveal": if canAct && !activeMode.isEmpty && collapsed { toggleSource() }
    default: break
    }
  }

  // A narrow window can hide the source list without changing the user's
  // choice in a full-size window. A manual reveal wins at the current size.
  func fitSidebar() {
    guard !activeMode.isEmpty, !fitting else { return }
    if !compact { narrowOverride = false }
    let hide = hiddenModes.contains(activeMode) || (compact && !narrowOverride)
    guard hide != collapsed else { return }
    fitting = true
    if hide && (desk?.window?.firstResponder === list.table || list.search.currentEditor() != nil) {
      desk?.window?.makeFirstResponder(desk?.web)
    }
    sidebar.isCollapsed = hide
    render()
    fitting = false
  }

  @objc func toggleSource() {
    guard canAct, !activeMode.isEmpty else { return }
    if collapsed {
      hiddenModes.remove(activeMode)
      narrowOverride = compact
    } else if narrowOverride {
      narrowOverride = false
    } else {
      hiddenModes.insert(activeMode)
    }
    fitSidebar()
  }
  @objc func focusList() {
    guard canAct else { return }
    if activeMode.isEmpty {
      desk?.performCommand(9)
      return
    }
    if collapsed { toggleSource() }
    desk?.window?.makeFirstResponder(list.search)
    list.search.selectText(nil)
  }
  @objc private func quickFind() { desk?.performCommand(9) }
  @objc private func alerts() { desk?.send("alerts") }
  @objc func chooseSection(_ sender: NSSegmentedControl) {
    guard canAct else { return }
    let index = sender.selectedSegment
    if ordinary.isEmpty {
      if (0...3).contains(index) { desk?.performCommand(index) }
    } else if (0...1).contains(index) {
      desk?.send(index == 0 ? "compare" : "overview")
    }
  }
  @objc private func selectItem(_ sender: NSMenuItem) {
    guard canAct else { return }
    if let action = sender.representedObject as? String {
      desk?.send(action)
    } else {
      desk?.performCommand(sender.tag)
    }
  }
  @objc private func step(_ sender: NSSegmentedControl) {
    guard canAct, let web = desk?.web else { return }
    if sender.selectedSegment == 0 && web.canGoBack { web.goBack() }
    if sender.selectedSegment == 1 && web.canGoForward { web.goForward() }
  }
  private func updateHistory() {
    guard let history, let web = desk?.web else { return }
    history.setEnabled(canAct && web.canGoBack, forSegment: 0)
    history.setEnabled(canAct && web.canGoForward, forSegment: 1)
  }
  // Keep the ordinary workspace free of unavailable tools. Reinsert them at
  // their original positions so AppKit still aligns the split-view divider.
  private func showResearchTools(_ show: Bool) {
    let tools: Set<NSToolbarItem.Identifier> = [
      ID.sidebar, .sidebarTrackingSeparator, ID.find, ID.alerts,
    ]
    if show {
      for (i, id) in toolbarDefaultItemIdentifiers(toolbar).enumerated() where tools.contains(id) {
        if !toolbar.items.contains(where: { $0.itemIdentifier == id }) {
          toolbar.insertItem(withItemIdentifier: id, at: min(i, toolbar.items.count))
        }
      }
    } else {
      for (i, item) in toolbar.items.enumerated().reversed()
      where tools.contains(item.itemIdentifier) {
        toolbar.removeItem(at: i)
      }
    }
  }

  private func render() {
    guard let mainSegments, let extras, let sideButton, let search, let bell else { return }
    let pro = ordinary.isEmpty
    let names = pro ? ["行情", "配置", "回测", "组合"] : ["组合对比", "我的资产"]
    mainSegments.segmentCount = names.count
    for (i, title) in names.enumerated() {
      mainSegments.setLabel(title, forSegment: i)
      mainSegments.setWidth(pro ? 58 : 88, forSegment: i)
      mainSegments.setToolTip(pro ? Self.names[i] + "  ⌘" + String(i + 1) : title, forSegment: i)
    }
    mainSegments.selectedSegment = pro ? (page < 4 ? page : -1) : (ordinary == "compare" ? 0 : 1)
    mainSegments.isEnabled = canAct
    list.inactive = !canAct
    sideButton.toolTip = collapsed ? "显示边栏  ⌃⌘S" : "隐藏边栏  ⌃⌘S"
    sideButton.isEnabled = canAct && !activeMode.isEmpty
    search.isEnabled = canAct && pro
    bell.isEnabled = canAct && pro
    bell.toolTip = unread > 0 && pro ? "提醒中心 · \(unread) 条未读" : "提醒中心"
    bell.image = NSImage(
      systemSymbolName: unread > 0 && pro ? "bell.badge" : "bell",
      accessibilityDescription: bell.toolTip)
    extras.isEnabled = canAct
    let menu = NSMenu()
    func action(_ label: String, _ key: String) {
      let item = menu.addItem(
        withTitle: label, action: #selector(selectItem(_:)), keyEquivalent: "")
      item.representedObject = key
      item.target = self
    }
    if pro {
      for i in 4..<Self.names.count {
        let item = menu.addItem(
          withTitle: Self.names[i], action: #selector(selectItem(_:)), keyEquivalent: String(i + 1))
        item.target = self
        item.tag = i
        item.state = page == i ? .on : .off
      }
      menu.addItem(.separator())
      let settings = menu.addItem(
        withTitle: "设置与备份…", action: #selector(selectItem(_:)), keyEquivalent: ",")
      settings.tag = 8
      settings.target = self
      action("键盘快捷键", "keys")
    } else if canStudy {
      action(factors ? "查看资产配置" : "查看因子选股", "factors")
    }
    action(dark ? "切换浅色模式" : "切换深色模式", "theme")
    action(pro ? "切换到普通模式" : "切换到专业模式", "mode")
    extras.menu = menu
    extras.toolTip = pro ? (page >= 4 ? Self.names[page] : "管理、助理和设置") : "工作台模式与外观"
    updateHistory()
  }

  func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    [
      ID.sidebar, .sidebarTrackingSeparator, ID.history, .flexibleSpace, ID.sections,
      .flexibleSpace, ID.find, ID.alerts, ID.more,
    ]
  }
  func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
    toolbarDefaultItemIdentifiers(toolbar)
  }
  func toolbar(
    _ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier,
    willBeInsertedIntoToolbar flag: Bool
  ) -> NSToolbarItem? {
    func icon(_ title: String, _ symbol: String, _ action: Selector) -> NSToolbarItem {
      let item = NSToolbarItem(itemIdentifier: id)
      item.label = title
      item.toolTip = title
      item.image = NSImage(systemSymbolName: symbol, accessibilityDescription: title)
      item.action = action
      item.target = self
      item.autovalidates = false
      return item
    }
    switch id {
    case ID.sidebar:
      sideButton = icon("切换边栏", "sidebar.left", #selector(toggleSource))
      sideButton.isNavigational = true
      sideButton.visibilityPriority = .high
      return sideButton
    case ID.history:
      history = NSSegmentedControl(
        images: ["chevron.backward", "chevron.forward"].compactMap {
          NSImage(systemSymbolName: $0, accessibilityDescription: nil)
        }, trackingMode: .momentary, target: self, action: #selector(step(_:)))
      history.segmentStyle = .separated
      history.setToolTip("后退  ⌘[", forSegment: 0)
      history.setToolTip("前进  ⌘]", forSegment: 1)
      let item = NSToolbarItem(itemIdentifier: id)
      item.label = "后退与前进"
      item.view = history
      item.isNavigational = true
      return item
    case ID.sections:
      mainSegments = NSSegmentedControl(
        labels: ["行情", "配置", "回测", "组合"], trackingMode: .selectOne, target: self,
        action: #selector(chooseSection(_:)))
      mainSegments.setAccessibilityLabel("工作区")
      mainSegments.segmentStyle = .automatic
      let item = NSToolbarItem(itemIdentifier: id)
      item.view = mainSegments
      item.label = "工作区"
      item.visibilityPriority = .high
      return item
    case ID.find:
      search = icon("搜索与快速前往  ⇧⌘K", "magnifyingglass", #selector(quickFind))
      return search
    case ID.alerts:
      bell = icon("提醒中心", "bell", #selector(alerts))
      return bell
    case ID.more:
      extras = NSMenuToolbarItem(itemIdentifier: id)
      extras.label = "管理与设置"
      extras.image = NSImage(systemSymbolName: "ellipsis.circle", accessibilityDescription: "管理与设置")
      extras.showsIndicator = false
      extras.autovalidates = false
      extras.visibilityPriority = .high
      return extras
    default: return nil
    }
  }
}
