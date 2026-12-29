import Cocoa

// Selections in a list navigate. Financial changes and the creation of
// studies always remain explicit commands inside the authenticated view.
final class SourceTable: NSTableView {
  var command: ((String, Int) -> Void)?
  var comparing = false
  var inactive = false
  var symbols = false
  var cycleMetric: (() -> Void)?
  var popup: ((Int) -> NSMenu?)?
  override func menu(for event: NSEvent) -> NSMenu? {
    guard !inactive else { return nil }
    return popup?(row(at: convert(event.locationInWindow, from: nil)))
  }
  override func mouseDown(with event: NSEvent) {
    guard !inactive else { return }
    let index = row(at: convert(event.locationInWindow, from: nil))
    if symbols && index >= 0 && event.modifierFlags.contains(.command) {
      command?(
        event.modifierFlags.contains(.option)
          ? "window" : event.modifierFlags.contains(.shift) ? "foreground" : "tab", index)
      return
    }
    if symbols && index >= 0
      && event.modifierFlags.intersection([.command, .control, .option, .shift]).isEmpty,
      let cell = view(atColumn: 0, row: index, makeIfNecessary: false) as? QuoteCell,
      cell.badgeFrame.contains(cell.convert(event.locationInWindow, from: nil))
    {
      cycleMetric?()
      return
    }
    if comparing && index >= 0 {
      window?.makeFirstResponder(self)
      command?("mark", index)
      return
    }
    super.mouseDown(with: event)
  }

  override func keyDown(with event: NSEvent) {
    if inactive { return }
    if !event.modifierFlags.intersection([.command, .control, .option]).isEmpty {
      super.keyDown(with: event)
      return
    }
    switch event.keyCode {
    case 36, 76: command?("select", selectedRow)
    case 49 where symbols: command?("mark", selectedRow)
    case 53 where comparing: command?("end", selectedRow)
    default: super.keyDown(with: event)
    }
  }
}

final class SourceListController: NSViewController, NSTableViewDelegate, NSTableViewDataSource,
  NSSearchFieldDelegate
{
  let search = NSSearchField()
  let table = SourceTable()
  let groups = NSPopUpButton(frame: .zero, pullsDown: false)
  let order = NSPopUpButton(frame: .zero, pullsDown: true)
  let status = NSTextField(labelWithString: "")
  private let message = NSTextField(wrappingLabelWithString: "")
  private(set) var rows: [SourceRow] = []
  private(set) var mode = ""
  private(set) var metric = QuoteMetric.percent {
    didSet {
      guard metric != oldValue else { return }
      refresh()
      for item in order.itemArray where item.action == #selector(setMetric(_:)) {
        item.state = item.tag == metric.rawValue ? .on : .off
      }
    }
  }
  private var selected = ""
  private var listChanged = false
  private var marked = Set<String>()
  private var watch = Set<String>()
  private var staged = Set<String>()
  private var groupOptions = [[String: String]]()
  private var sortOptions = [[String: String]]()
  private var sortMode = ""
  private var appliedQuery = ""
  private var pendingQuery: String?
  private var waitingForFirst: Bool?
  private var isRendering = false
  var greenUp = false { didSet { if oldValue != greenUp { refresh() } } }
  var emit: ((String, String) -> Void)?
  var inactive: Bool = false {
    didSet {
      for control: NSControl in [search, groups, order, table] { control.isEnabled = !inactive }
      table.inactive = inactive
    }
  }

  override func loadView() {
    view = NSView(frame: NSRect(x: 0, y: 0, width: 322, height: 780))
    search.placeholderString = "代码、名称或指数"
    search.controlSize = .large
    search.delegate = self
    search.setAccessibilityLabel("搜索股票和 ETF")
    search.sendsSearchStringImmediately = true
    search.target = self
    search.action = #selector(submitSearch)
    search.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    groups.isBordered = false
    groups.font = .systemFont(ofSize: 14, weight: .semibold)
    groups.setAccessibilityLabel("关注列表")
    groups.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    groups.target = self
    groups.action = #selector(group)
    order.isBordered = false
    order.setAccessibilityLabel("列表排序")
    order.toolTip = "列表排序"
    table.headerView = nil
    table.allowsColumnReordering = false
    table.allowsColumnResizing = false
    table.allowsMultipleSelection = false
    table.allowsEmptySelection = true
    table.intercellSpacing = NSSize(width: 0, height: 2)
    table.rowHeight = 57
    table.style = .inset
    table.backgroundColor = .clear
    table.setAccessibilityLabel("行情标的")
    let column = NSTableColumn(identifier: NSUserInterfaceItemIdentifier("Entry"))
    column.resizingMask = .autoresizingMask
    table.addTableColumn(column)
    table.columnAutoresizingStyle = .lastColumnOnlyAutoresizingStyle
    table.delegate = self
    table.dataSource = self
    table.command = { [weak self] action, index in self?.perform(action, index) }
    table.popup = { [weak self] row in self?.context(row) }
    table.cycleMetric = { [weak self] in
      guard let self, !self.inactive else { return }
      self.metric = self.metric.next
    }
    let scroll = NSScrollView()
    scroll.drawsBackground = false
    scroll.borderType = .noBorder
    scroll.hasVerticalScroller = true
    scroll.autohidesScrollers = true
    scroll.documentView = table
    message.alignment = .center
    message.textColor = .secondaryLabelColor
    status.alignment = .center
    status.textColor = .secondaryLabelColor
    status.font = .systemFont(ofSize: 11)
    status.lineBreakMode = .byTruncatingTail
    status.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
    for element: NSView in [search, groups, order, scroll, message, status] {
      view.addSubview(element)
      element.translatesAutoresizingMaskIntoConstraints = false
    }
    let guide = view.safeAreaLayoutGuide
    NSLayoutConstraint.activate([
      search.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 12),
      search.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -12),
      search.topAnchor.constraint(equalTo: guide.topAnchor, constant: 6),
      groups.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 9),
      groups.topAnchor.constraint(equalTo: search.bottomAnchor, constant: 9),
      groups.trailingAnchor.constraint(lessThanOrEqualTo: order.leadingAnchor, constant: -6),
      order.centerYAnchor.constraint(equalTo: groups.centerYAnchor),
      order.trailingAnchor.constraint(equalTo: search.trailingAnchor),
      order.widthAnchor.constraint(equalToConstant: 34),
      scroll.topAnchor.constraint(equalTo: groups.bottomAnchor, constant: 6),
      scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
      scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
      scroll.bottomAnchor.constraint(equalTo: status.topAnchor, constant: -7),
      message.leadingAnchor.constraint(equalTo: search.leadingAnchor),
      message.trailingAnchor.constraint(equalTo: search.trailingAnchor),
      message.topAnchor.constraint(equalTo: scroll.topAnchor, constant: 20),
      status.leadingAnchor.constraint(equalTo: search.leadingAnchor),
      status.trailingAnchor.constraint(equalTo: search.trailingAnchor),
      status.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -10),
    ])
    search.nextKeyView = groups
    groups.nextKeyView = order
    order.nextKeyView = table
  }

  func numberOfRows(in tableView: NSTableView) -> Int { rows.count }
  func tableView(_ tableView: NSTableView, viewFor column: NSTableColumn?, row index: Int)
    -> NSView?
  {
    guard rows.indices.contains(index) else { return nil }
    let cell =
      table.makeView(withIdentifier: QuoteCell.reuse, owner: nil) as? QuoteCell
      ?? QuoteCell(frame: .zero)
    paint(cell, rows[index])
    return cell
  }
  private func paint(_ cell: QuoteCell, _ row: SourceRow) {
    cell.configure(
      row, quote: mode == "quotes", marked: marked.contains(row.id),
      favourite: watch.contains(row.id), greenUp: greenUp, metric: metric)
  }
  private func refresh() {
    guard isViewLoaded else { return }
    let range = table.rows(in: table.visibleRect)
    guard range.location != NSNotFound else { return }
    for index in range.location..<NSMaxRange(range) where rows.indices.contains(index) {
      if let cell = table.view(atColumn: 0, row: index, makeIfNecessary: false) as? QuoteCell {
        paint(cell, rows[index])
      }
    }
  }

  func tableViewSelectionDidChange(_ notification: Notification) {
    guard !isRendering, !inactive, !table.comparing else { return }
    perform("select", table.selectedRow)
  }
  func perform(_ action: String, _ index: Int) {
    if inactive { return }
    if action == "end" {
      emit?(action, "")
      return
    }
    guard rows.indices.contains(index) else { return }
    emit?(action, rows[index].id)
  }
  private func context(_ index: Int) -> NSMenu? {
    guard !inactive, mode == "quotes", rows.indices.contains(index), let id = rows[index].symbol
    else { return nil }
    let menu = NSMenu()
    func item(_ name: String, _ action: String) {
      let button = menu.addItem(withTitle: name, action: #selector(useMenu(_:)), keyEquivalent: "")
      button.target = self
      button.representedObject = [action, id]
    }
    item("在新标签页中打开", "foreground")
    item("在新窗口中打开", "window")
    menu.addItem(.separator())
    item(marked.contains(id) ? "从对比移除" : "加入对比", "mark")
    item(watch.contains(id) ? "从自选移除" : "加入自选", "star")
    if let peer = rows[index].peer { item("比较" + peer + "标的", "peer") }
    if rows[index].studyable { item(staged.contains(id) ? "从待回测移除" : "加入待回测", "stage") }
    menu.addItem(.separator())
    item("打开当前列表的筛选表", "filter")
    return menu
  }
  @objc private func useMenu(_ item: NSMenuItem) {
    guard !inactive, let values = item.representedObject as? [String], values.count == 2 else {
      return
    }
    emit?(values[0], values[1])
  }

  @objc func group() {
    guard !inactive, let id = groups.selectedItem?.representedObject as? String else { return }
    guard id != "search" else { return }
    resetSearch()
    emit?("group", id)
  }
  @objc private func setMetric(_ item: NSMenuItem) {
    if !inactive, let picked = QuoteMetric(rawValue: item.tag) { metric = picked }
  }
  @objc private func sort(_ item: NSMenuItem) {
    guard !inactive, let id = item.representedObject as? String else { return }
    emit?("sort", id)
  }
  func controlTextDidChange(_ notification: Notification) {
    guard !inactive, (search.currentEditor() as? NSTextView)?.hasMarkedText() != true else {
      return
    }
    let query = String(search.stringValue.prefix(80))
    if query != search.stringValue { search.stringValue = query }
    guard query != (pendingQuery ?? appliedQuery) else { return }
    waitingForFirst = nil
    pendingQuery = query
    emit?("search", query)
  }
  func resetSearch() {
    pendingQuery = nil
    waitingForFirst = nil
    appliedQuery = ""
    search.stringValue = ""
  }
  @objc func submitSearch() {
    // AppKit may send the cancel-button action without a text-change event.
    if search.stringValue.isEmpty {
      controlTextDidChange(Notification(name: NSControl.textDidChangeNotification))
    }
  }
  private func commitFirst(submit: Bool) {
    guard !inactive, !rows.isEmpty else { return }
    view.window?.makeFirstResponder(table)
    isRendering = true
    table.selectRowIndexes(IndexSet(integer: 0), byExtendingSelection: false)
    table.scrollRowToVisible(0)
    isRendering = false
    if !table.comparing || submit { perform("select", 0) }
  }
  func control(_ control: NSControl, textView: NSTextView, doCommandBy selector: Selector) -> Bool {
    if textView.hasMarkedText() || inactive { return false }
    let submit = selector == #selector(NSResponder.insertNewline(_:))
    guard submit || selector == #selector(NSResponder.moveDown(_:)) else { return false }
    // A key event can reach AppKit before WebKit has applied the search.
    // Never take row zero of the previous symbols as the new match.
    if pendingQuery != nil {
      waitingForFirst = submit
    } else {
      commitFirst(submit: submit)
    }
    return true
  }

  func apply(rows entries: [SourceRow], mode: String) {
    loadViewIfNeeded()
    isRendering = true
    defer { isRendering = false }
    if mode != self.mode {
      resetSearch()
      search.placeholderString = mode == "quotes" ? "代码、名称或指数" : "搜索已存方案"
      search.setAccessibilityLabel(mode == "quotes" ? "搜索股票和 ETF" : "搜索已存方案")
      groups.setAccessibilityLabel(mode == "quotes" ? "关注列表" : "方案分类")
      table.setAccessibilityLabel(mode == "quotes" ? "行情标的" : "策略列表")
      table.rowHeight = mode == "quotes" ? 57 : 51
      selected = ""
    }
    self.mode = mode
    table.symbols = mode == "quotes"
    rows = entries
    listChanged = true
    table.reloadData()
    message.isHidden = !rows.isEmpty
  }
  func apply(selection info: [String: Any]) {
    guard let id = info["active"] as? String, let options = info["groups"] as? [[String: String]],
      let sorting = info["sort"] as? [[String: String]], let group = info["group"] as? String,
      let current = info["order"] as? String, let query = info["query"] as? String
    else { return }
    isRendering = true
    defer { isRendering = false }
    appliedQuery = query
    if pendingQuery == query {
      pendingQuery = nil
      if let submit = waitingForFirst {
        waitingForFirst = nil
        DispatchQueue.main.async { [weak self] in
          guard let self, self.pendingQuery == nil, self.appliedQuery == query else { return }
          self.commitFirst(submit: submit)
        }
      }
    }
    if pendingQuery == nil && (search.currentEditor() as? NSTextView)?.hasMarkedText() != true
      && search.stringValue != query
    {
      search.stringValue = query
    }
    status.stringValue = info["status"] as? String ?? ""
    message.stringValue = query.isEmpty ? (group == "watch" ? "点按星号加入自选" : "暂无标的") : "没有匹配的结果"
    if groupOptions != options {
      groupOptions = options
      groups.removeAllItems()
      for entry in options {
        guard let key = entry["id"], let text = entry["title"] else { continue }
        let item = NSMenuItem(title: text, action: nil, keyEquivalent: "")
        item.representedObject = key
        groups.menu?.addItem(item)
      }
    }
    if let item = groups.itemArray.first(where: { $0.representedObject as? String == group }),
      groups.selectedItem !== item
    {
      groups.select(item)
    }
    let caption = mode == "quotes" ? "排序与显示指标" : "列表排序"
    order.toolTip = caption
    order.setAccessibilityLabel(caption)
    if sortOptions != sorting || sortMode != mode {
      sortMode = mode
      sortOptions = sorting
      order.removeAllItems()
      order.addItem(withTitle: "")
      order.item(at: 0)?.image = NSImage(
        systemSymbolName: "arrow.up.arrow.down", accessibilityDescription: "排序")
      order.isHidden = sorting.isEmpty
      for entry in sorting {
        guard let key = entry["id"], let text = entry["title"] else { continue }
        let item = NSMenuItem(title: text, action: #selector(sort(_:)), keyEquivalent: "")
        item.target = self
        item.representedObject = key
        order.menu?.addItem(item)
      }
      if mode == "quotes" {
        order.menu?.addItem(.separator())
        for metric in QuoteMetric.allCases {
          let item = NSMenuItem(
            title: "显示" + metric.label, action: #selector(setMetric(_:)), keyEquivalent: "")
          item.target = self
          item.tag = metric.rawValue
          item.state = metric == self.metric ? .on : .off
          order.menu?.addItem(item)
        }
      }
    }
    for item in order.itemArray.dropFirst() where item.action == #selector(sort(_:)) {
      item.state = item.representedObject as? String == current ? .on : .off
    }
    staged = Set(info["staged"] as? [String] ?? [])
    let earlier = marked
    let before = watch
    marked = Set(info["marked"] as? [String] ?? [])
    watch = Set(info["saved"] as? [String] ?? [])
    table.comparing = !marked.isEmpty
    if before != watch || earlier != marked { refresh() }
    let row = rows.firstIndex { $0.id == id }
    if let row {
      if selected != id || table.selectedRow != row {
        table.selectRowIndexes(IndexSet(integer: row), byExtendingSelection: false)
      }
      if selected != id || listChanged {
        let target = table.rect(ofRow: row)
        let bounds = table.visibleRect
        // A search, restored list or new tab can jump hundreds of rows.
        // Leave room for scanning both neighbours without moving a row
        // that's already in view or recentering on each arrow key.
        if bounds.height > 0
          && (target.minY > bounds.maxY + target.height
            || target.maxY < bounds.minY - target.height)
        {
          let count = max(1, Int(bounds.height / (table.rowHeight + table.intercellSpacing.height)))
          let top = table.rect(ofRow: max(0, row - count / 2)).minY
          table.scroll(NSPoint(x: 0, y: top))
        } else if target.minY < bounds.minY || target.maxY > bounds.maxY {
          table.scrollRowToVisible(row)
        }
      }
    } else {
      table.deselectAll(nil)
    }
    listChanged = false
    selected = id
  }
}
