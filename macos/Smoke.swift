#if QA_SMOKE
  import Cocoa
  import WebKit

  // Uses the real app executable, WebKit, menu actions, file delegates, lock and
  // service. Native file chooser results are injected into a temporary home.
  extension Workbench {
    struct Failed: Error {}
    func smokeCheck() async {
      let root = URL(fileURLWithPath: ProcessInfo.processInfo.environment["QUANTAGENT_HOME"]!)
      let file = root.appendingPathComponent("export-test.csv")
      var step = "startup"
      func waitFor(_ web: WKWebView, _ js: String) async throws {
        for _ in 0..<100 {
          if (try? await web.evaluateJavaScript(js)) as? Bool == true { return }
          try await Task.sleep(for: .milliseconds(120))
        }
        let state = try? await web.evaluateJavaScript(
          "[location.pathname,document.querySelectorAll('.titlebar').length,document.querySelectorAll('dialog[open]').length,!!document.querySelector('.ledger'),!!document.querySelector('.composer')].join(' / ')"
        )
        print("view", (state as? String) ?? "-")
        throw Failed()
      }
      func tap(_ web: WKWebView, _ title: String) async throws {
        try await waitFor(
          web,
          "[...document.querySelectorAll('button')].some(b=>b.getClientRects().length&&!b.disabled&&b.textContent.trim()==='\(title)')"
        )
        web.callAsyncJavaScript(
          "Array.from(document.querySelectorAll('button')).find(b=>b.getClientRects().length&&!b.disabled&&b.textContent.trim()===title).click()",
          arguments: ["title": title], in: nil, in: .page, completionHandler: nil)
      }
      func choose(_ menu: String, _ label: String) throws {
        guard let group = NSApp.mainMenu?.item(withTitle: menu)?.submenu,
          let action = group.item(withTitle: label), action.target === self
        else { throw Failed() }
        group.performActionForItem(at: group.index(of: action))
      }
      func checkEdits(_ desk: DeskWindow) async -> Bool {
        await withCheckedContinuation { c in desk.hasEdits { c.resume(returning: $0) } }
      }
      let other = LocalServer()
      var ok = false
      do {
        guard let first = desks.first, server.owned else { throw Failed() }
        let web = first.web
        try await waitFor(
          web,
          "!!document.querySelector('#main-content h1') && !location.hash && !!sessionStorage.getItem('qa-token')"
        )
        step = "native quote sidebar"
        try await waitFor(
          web,
          "document.documentElement.dataset.appkit==='true' && !!document.querySelector('.watch .m-plot') && !document.querySelector('.watch-list,.pro-rail')"
        )
        let shell = first.workspace
        let list = shell.list
        for _ in 0..<50 {
          if list.rows.count == 5 { break }
          try await Task.sleep(for: .milliseconds(80))
        }
        guard shell.activeMode == "quotes", !shell.collapsed, first.window?.toolbar != nil,
          list.rows.count == 5
        else {
          print("quotes", shell.activeMode, shell.collapsed, list.rows.count)
          throw Failed()
        }
        func clickBadge(_ row: Int) throws {
          guard let host = list.table.window,
            let cell = list.table.view(atColumn: 0, row: row, makeIfNecessary: true) as? QuoteCell
          else { throw Failed() }
          cell.layoutSubtreeIfNeeded()
          let area = cell.badgeFrame
          let point = cell.convert(NSPoint(x: area.midX, y: area.midY), to: nil)
          for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
            guard
              let press = NSEvent.mouseEvent(
                with: type, location: point, modifierFlags: [],
                timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: host.windowNumber,
                context: nil, eventNumber: 0, clickCount: 1, pressure: 1)
            else { throw Failed() }
            host.sendEvent(press)
          }
        }
        func openChart(_ selector: String) async throws -> ChartWindow {
          let count = shell.charts.count
          let js = "document.querySelector('\(selector) .chart-detach:not(:disabled)')"
          try await waitFor(web, "!!" + js)
          _ = try await web.evaluateJavaScript(js + ".click()")
          for _ in 0..<50 {
            if shell.charts.count > count, let chart = shell.charts.last {
              chart.window?.order(.below, relativeTo: 0)
              chart.window?.displayIfNeeded()
              return chart
            }
            try await Task.sleep(for: .milliseconds(100))
          }
          throw Failed()
        }
        step = "validating native series and return units"
        var payload: [String: Any] = [
          "title": "区间测试", "note": "", "days": ["2024-01-02", "2024-01-03"], "scale": "percent",
          "compounded": true,
          "lines": [["name": "示例", "digits": 2, "values": [25, 50]]],
        ]
        guard let series = ChartSnapshot.read(payload),
          series.delta(series.lines[0], from: 1, to: 0) == "+20.00%"
        else { throw Failed() }
        payload["days"] = ["2024-01-03", "2024-01-03"]
        guard ChartSnapshot.read(payload) == nil else { throw Failed() }
        payload["days"] = ["2024-01-02", "2024-01-03", "2024-01-04"]
        guard ChartSnapshot.read(payload) == nil else { throw Failed() }
        step = "clicking price change never changes the active security"
        // AppKit only delivers mouse events to an ordered window. Keep the
        // isolated test window behind other windows and never activate it.
        first.window?.order(.below, relativeTo: 0)
        first.window?.contentView?.superview?.layoutSubtreeIfNeeded()
        try await Task.sleep(for: .milliseconds(250))
        let picked = list.table.selectedRow
        let sample = picked == 0 ? 1 : 0
        for value in [QuoteMetric.amount, .valuation, .percent] {
          try clickBadge(sample)
          guard list.metric == value, list.table.selectedRow == picked else { throw Failed() }
        }
        step = "detached native quote chart and keyboard inspection"
        let native = try await openChart(".watch")
        let graph = native.graph
        guard let host = native.window, graph.data.scale == .price, graph.data.volume != nil,
          host.contentView === graph, graph.visible.count > 15
        else { throw Failed() }
        let last = graph.cursor
        func key(_ code: UInt16, _ flags: NSEvent.ModifierFlags = []) throws {
          guard
            let event = NSEvent.keyEvent(
              with: .keyDown, location: .zero, modifierFlags: flags,
              timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: host.windowNumber,
              context: nil,
              characters: "", charactersIgnoringModifiers: "", isARepeat: false, keyCode: code)
          else { throw Failed() }
          graph.keyDown(with: event)
        }
        try key(123, [.shift, .option])
        guard graph.cursor == last - 10,
          graph.accessibilityValueDescription()?.contains("至") == true
        else { throw Failed() }
        try key(36)
        guard graph.visible.count == 11 else { throw Failed() }
        try key(53)
        guard graph.visible.count == last + 1, graph.accessibilityPerformDecrement(),
          graph.cursor == last - 1
        else { throw Failed() }
        host.close()
        guard shell.charts.isEmpty else { throw Failed() }
        step = "return key during rapid native filtering"
        for text in ["51", "5188", "518880"] {
          list.search.stringValue = text
          list.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification))
        }
        guard
          list.control(
            list.search, textView: NSTextView(),
            doCommandBy: #selector(NSResponder.insertNewline(_:)))
        else { throw Failed() }
        try await waitFor(
          web, "document.querySelector('.quote-title')?.textContent.includes('518880.SH')")
        guard list.rows.count == 1, list.rows.first?.id == "518880.SH",
          list.search.stringValue == "518880"
        else { throw Failed() }
        list.search.stringValue = ""
        list.submitSearch()
        for _ in 0..<40 {
          if list.rows.count == 5 { break }
          try await Task.sleep(for: .milliseconds(80))
        }
        guard list.rows.count == 5 else { throw Failed() }
        step = "native search, select, multi-select"
        list.search.stringValue = "纳指"
        list.controlTextDidChange(Notification(name: NSControl.textDidChangeNotification))
        for _ in 0..<40 {
          if list.rows.count == 3 { break }
          try await Task.sleep(for: .milliseconds(80))
        }
        guard list.rows.count == 3,
          let i = list.rows.firstIndex(where: { $0.symbol == "513100.SH" }),
          let j = list.rows.firstIndex(where: { $0.symbol == "513300.SH" })
        else { throw Failed() }
        list.table.selectRowIndexes(IndexSet(integer: i), byExtendingSelection: false)
        try await waitFor(
          web, "document.querySelector('.quote-title')?.textContent.includes('513100.SH')")
        list.perform("mark", i)
        try await waitFor(web, "!!document.querySelector('.quote-actions.choosing')")
        list.perform("mark", j)
        try await waitFor(
          web, "document.querySelectorAll('.watch .sc-interval tbody tr').length===2")
        step = "detached comparison survives switching to backtests"
        let comparison = try await openChart(".watch")
        guard comparison.graph.data.lines.count == 2, comparison.graph.data.compounded == true
        else { throw Failed() }
        step = "checking valuations preserves the comparison"
        try clickBadge(i)
        try clickBadge(i)
        guard list.metric == .valuation, !list.rows[i].valuation.isEmpty else { throw Failed() }
        try await waitFor(
          web, "document.querySelectorAll('.watch .sc-interval tbody tr').length===2")
        guard let order = list.order.menu, let pct = order.item(withTitle: "显示涨跌幅") else {
          throw Failed()
        }
        order.performActionForItem(at: order.index(of: pct))
        guard list.metric == .percent else { throw Failed() }
        first.window?.orderOut(nil)
        step = "run two local selections"
        try await tap(web, "全部回测 · 2 只")
        try await waitFor(
          web,
          "!!document.querySelector('.rule-workspace .curve') && !document.querySelector('dialog[open]') && document.querySelectorAll('.lab-editor .pool-row').length===2"
        )
        guard shell.activeMode == "studies", await checkEdits(first) else { throw Failed() }
        step = "native simulation and comparison coexist"
        let simulation = try await openChart(".rule-workspace")
        guard shell.charts.count == 2, comparison.graph.data.lines.count == 2,
          simulation.graph.data.compounded == true,
          simulation.graph.data.note.contains("历史模拟")
        else { throw Failed() }
        comparison.close()
        simulation.close()
        guard shell.charts.isEmpty else { throw Failed() }
        step = "strategy JSON uses a local file, not holdings or results"
        try choose("文件", "导入或导出策略参数…")
        try await tap(web, "导出参数…")
        for _ in 0..<100 {
          if FileManager.default.fileExists(atPath: file.path) { break }
          try await Task.sleep(for: .milliseconds(90))
        }
        let json = try Data(contentsOf: file)
        guard let document = try JSONSerialization.jsonObject(with: json) as? [String: Any],
          Set(document.keys) == ["format", "study"],
          document["format"] as? String == "quantagent.study/v1"
        else { throw Failed() }
        try FileManager.default.removeItem(at: file)
        try await waitFor(web, "!document.querySelector('dialog[open]')")
        step = "protected draft"
        guard let sample = list.rows.firstIndex(where: { $0.id.hasPrefix("example-") }) else {
          throw Failed()
        }
        list.perform("select", sample)
        try await tap(web, "取消")
        try await waitFor(web, "!document.querySelector('dialog[open]')")
        step = "save the first study from the native file menu"
        try choose("文件", "保存策略或组合…")
        try await waitFor(
          web,
          "document.activeElement?.hasAttribute('data-select-name') && document.activeElement.selectionStart===0 && document.activeElement.selectionEnd===document.activeElement.value.length"
        )
        try await tap(web, "确认保存")
        try await waitFor(
          web,
          "!document.querySelector('dialog[open]') && !document.querySelector('.lab-switch .sample-label')"
        )
        step = "return to comparison"
        try choose("前往", "后退")
        try await waitFor(web, "!!document.querySelector('.quote-actions.choosing')")
        list.perform("end", 0)
        try await waitFor(web, "!document.querySelector('.quote-actions.choosing')")
        step = "compose local simulations"
        guard let secondFund = list.rows.firstIndex(where: { $0.symbol == "513300.SH" }) else {
          throw Failed()
        }
        list.perform("select", secondFund)
        try await waitFor(
          web, "document.querySelector('.quote-title')?.textContent.includes('513300.SH')")
        try await tap(web, "加入回测")
        try await tap(web, "回测 1 只")
        try await tap(web, "保存策略")
        try await tap(web, "确认保存")
        try await waitFor(
          web,
          "!document.querySelector('dialog[open]') && !document.querySelector('.lab-switch .sample-label')"
        )
        try await tap(web, "加入组合")
        try await waitFor(web, "!!document.querySelector('dialog .picker-list button')")
        _ = try await web.evaluateJavaScript(
          "[...document.querySelectorAll('dialog .picker-list button')].find(v=>v.textContent.includes('2 只 ETF')).click()"
        )
        try await waitFor(
          web,
          "!!document.querySelector('.rule-workspace .curve') && document.querySelector('.lab-panels')?.textContent.includes('策略贡献')"
        )
        try await tap(web, "保存组合")
        try await tap(web, "确认保存")
        try await waitFor(
          web,
          "!document.querySelector('dialog[open]') && !document.querySelector('.lab-switch .sample-label')"
        )
        step = "reopen local portfolio"
        try choose("前往", "策略工作台")
        try await waitFor(
          web,
          "!!document.querySelector('.lab-editor') && document.querySelectorAll('.lab-editor .pool-row').length===1"
        )
        try choose("前往", "策略组合")
        try await waitFor(web, "document.querySelectorAll('.lab-editor .pool-row').length===2")
        guard !(await checkEdits(first)) else { throw Failed() }
        try choose("前往", "行情与估值")
        try await waitFor(web, "!!document.querySelector('.watch .m-plot')")
        step = "collapse sidebar"
        try choose("显示", "显示或隐藏边栏")
        guard shell.collapsed else { throw Failed() }
        try choose("显示", "显示或隐藏边栏")
        guard !shell.collapsed else { throw Failed() }
        step = "restricted navigation"
        for bad in [
          "https://example.org/", "file:///tmp/", "http://127.0.0.1:1/", "http://localhost:8765/",
        ] {
          if first.session.allows(URL(string: bad)!) { throw Failed() }
        }
        step = "reuse"
        try other.start()
        for _ in 0..<100 {
          if other.session != nil { break }
          try await Task.sleep(for: .milliseconds(100))
        }
        guard other.session?.url == server.session?.url, !other.owned else { throw Failed() }
        other.stop()
        step = "desktop command"
        try choose("前往", "账户持仓")
        try choose("显示", "放大")
        guard web.pageZoom > 1 else { throw Failed() }
        try choose("显示", "实际大小")
        guard web.pageZoom == 1 else { throw Failed() }
        try await waitFor(web, "document.querySelector('.ledger h1')?.textContent==='账户持仓'")
        guard !(await checkEdits(first)) else { throw Failed() }
        step = "navigation and appearance"
        try choose("前往", "后退")
        try await waitFor(
          web, "!document.querySelector('.ledger') && document.title.includes('行情与估值')")
        try choose("前往", "前进")
        try await waitFor(web, "!!document.querySelector('.ledger h1')")
        for style in [NSAppearance.Name.darkAqua, .aqua] {
          first.send("theme")
          for _ in 0..<25 {
            if first.window?.appearance?.name == style { break }
            try await Task.sleep(for: .milliseconds(100))
          }
          guard first.window?.appearance?.name == style,
            first.window?.titlebarAppearsTransparent == true
          else { throw Failed() }
        }
        step = "ordinary mode and return to open work"
        func toolbarIDs() -> [NSToolbarItem.Identifier] {
          first.window?.toolbar?.items.map { $0.itemIdentifier } ?? []
        }
        let fullTools = toolbarIDs()
        first.send("mode")
        try await waitFor(
          web, "document.title.startsWith('我的资产') || document.title.startsWith('组合对比')")
        first.send("overview")
        try await waitFor(
          web, "document.title.startsWith('我的资产') && !document.querySelector('.ledger')")
        guard !toolbarIDs().contains(Workspace.ID.sidebar),
          !toolbarIDs().contains(Workspace.ID.find),
          !toolbarIDs().contains(Workspace.ID.alerts)
        else { throw Failed() }
        first.send("compare")
        try await waitFor(web, "document.title.startsWith('组合对比')")
        first.send("mode")
        try await waitFor(web, "!!document.querySelector('.ledger h1')")
        guard fullTools == toolbarIDs() else { throw Failed() }
        step = "WebKit export"
        _ = try await web.evaluateJavaScript(
          """
          (()=>{let a=document.createElement('a');a.href=URL.createObjectURL(new Blob(['qa,1'],{type:'text/csv'}));a.download='test.csv';a.click();return true})()
          """)
        for _ in 0..<80 {
          if FileManager.default.fileExists(atPath: file.path) { break }
          try await Task.sleep(for: .milliseconds(100))
        }
        guard try String(contentsOf: file, encoding: .utf8) == "qa,1" else { throw Failed() }
        step = "WebKit file selection"
        _ = try await web.evaluateJavaScript(
          """
          (()=>{let f=document.createElement('input');f.type='file';f.id='qa-smoke-file';document.body.appendChild(f);f.click();return true})()
          """)
        try await waitFor(web, "document.querySelector('#qa-smoke-file').files[0]?.size===4")
        step = "new window"
        try choose("文件", "新建工作台窗口")
        guard desks.count == 2, let second = desks.last else { throw Failed() }
        try await waitFor(
          second.web,
          "!!document.querySelector('#main-content h1') && !location.hash && !!sessionStorage.getItem('qa-token')"
        )
        step = "independent views"
        try choose("前往", "投资研究")
        try await waitFor(second.web, "!!document.querySelector('.composer textarea')")
        try await waitFor(web, "document.querySelector('.ledger h1')?.textContent==='账户持仓'")
        step = "unsaved question"
        _ = try await second.web.evaluateJavaScript(
          """
          (()=>{let t=document.querySelector('.composer textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'核对风险');t.dispatchEvent(new Event('input',{bubbles:true}));return true})()
          """)
        try await Task.sleep(for: .milliseconds(250))
        guard await checkEdits(second) else { throw Failed() }
        step = "draft retention"
        second.performCommand(7)
        try await waitFor(second.web, "!!document.querySelector('.journal-grid')")
        second.performCommand(6)
        try await waitFor(
          second.web, "document.querySelector('.composer textarea')?.value==='核对风险'")
        step = "open in a new window"
        _ = try await web.evaluateJavaScript(
          """
          (()=>{window.open('/?view=journal','_blank');return true})()
          """)
        for _ in 0..<45 {
          if desks.count == 3 { break }
          try await Task.sleep(for: .milliseconds(100))
        }
        guard desks.count == 3, let third = desks.last else { throw Failed() }
        try await waitFor(
          third.web, "!!document.querySelector('.journal-grid') && !location.hash && !window.opener"
        )
        try await waitFor(web, "!!document.querySelector('.ledger h1')")
        try await waitFor(
          second.web, "document.querySelector('.composer textarea')?.value==='核对风险'")
        step = "return to markets in third window"
        third.performCommand(0)
        try await waitFor(third.web, "!!document.querySelector('.watch .m-plot')")
        guard let index = third.workspace.list.rows.firstIndex(where: { $0.id == "518880.SH" })
        else { throw Failed() }
        step = "independent symbol tab"
        third.workspace.list.perform("tab", index)
        guard desks.count == 4, let tab = desks.last else { throw Failed() }
        try await waitFor(
          tab.web,
          "document.querySelector('.quote-title')?.textContent.includes('518880.SH') && !location.hash"
        )
        guard third.window?.tabbedWindows?.contains(tab.window!) == true else { throw Failed() }
        step = "finder"
        first.performCommand(9)
        try await waitFor(web, "!!document.querySelector('dialog[open] [role=combobox]')")
        ok = true
      } catch {
        print("macOS test failed at", step)
      }
      other.stop()
      server.stop()
      let access = root.appendingPathComponent(".access.json")
      for _ in 0..<80 {
        if !FileManager.default.fileExists(atPath: access.path) { break }
        try? await Task.sleep(for: .milliseconds(100))
      }
      if FileManager.default.fileExists(atPath: access.path) {
        print("shutdown failed")
        ok = false
      }
      if ok {
        print(
          "macOS app smoke passed: startup, reuse, menus, theme, navigation, ordinary and professional toolbars, quote list, search, detached charts and measurements, comparison, local backtests and saved portfolio, three windows and a symbol tab, file input/output, drafts, search, shutdown"
        )
      }
      exit(ok ? 0 : 1)
    }
  }
#endif
