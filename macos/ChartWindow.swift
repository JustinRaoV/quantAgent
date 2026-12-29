import Cocoa

// Immutable values for one explicit inspection. This window does not contain a web
// view, an account identifier, a session token or a connection to the service.
struct ChartSnapshot: Decodable {
  enum Scale: String, Decodable { case price, percent, bp, yuan }
  struct Line: Decodable {
    let name: String
    let values: [Double?]
    let digits: Int
    let dotted: Bool?
  }
  let title: String
  let note: String
  let days: [String]
  let scale: Scale
  let compounded: Bool?
  let lines: [Line]
  let volume: [Double?]?
  let volumeUnit: String?
  let estimated: [Bool]?
  let ohl: [[Double]]?

  static func read(_ body: [String: Any]) -> Self? {
    guard let days = body["days"] as? [String], (2...20000).contains(days.count),
      let lines = body["lines"] as? [Any], (1...8).contains(lines.count),
      JSONSerialization.isValidJSONObject(body),
      let json = try? JSONSerialization.data(withJSONObject: body),
      let payload = try? JSONDecoder().decode(Self.self, from: json),
      payload.valid
    else { return nil }
    return payload
  }

  private var valid: Bool {
    let n = days.count
    func numeric(_ v: Double) -> Bool { v.isFinite && abs(v) < 1e18 }
    func validSeries(_ v: [Double?]) -> Bool {
      v.count == n && v.allSatisfy { $0.map(numeric) ?? true }
    }
    guard !title.isEmpty, title.count <= 250, note.count <= 256,
      compounded != true || scale == .percent,
      days.allSatisfy({ day in
        let bytes = Array(day.utf8)
        return bytes.count == 10
          && bytes.enumerated().allSatisfy {
            ($0.offset == 4 || $0.offset == 7) ? $0.element == 45 : (48...57).contains($0.element)
          }
      }),
      zip(days, days.dropFirst()).allSatisfy({ $0 < $1 }),
      lines.allSatisfy({
        !$0.name.isEmpty && $0.name.count <= 144 && (0...6).contains($0.digits)
          && validSeries($0.values)
      }),
      lines.contains(where: { $0.values.contains(where: { $0 != nil }) })
    else { return false }
    if let volume {
      guard ["股", "份"].contains(volumeUnit), estimated?.count == n, validSeries(volume),
        volume.allSatisfy({ ($0 ?? 0) >= 0 })
      else { return false }
    }
    if let ohl {
      guard scale == .price, ohl.count == n else { return false }
      for (i, row) in ohl.enumerated() {
        guard row.count == 3, row.allSatisfy(numeric), let close = lines[0].values[i],
          row[2] <= min(row[0], close), row[1] >= max(row[0], close)
        else { return false }
      }
    }
    return true
  }

  func display(_ v: Double?, _ digits: Int) -> String {
    guard let v else { return "—" }
    if scale == .yuan {
      return "¥" + v.formatted(.number.precision(.fractionLength(digits)))
    }
    let suffix = scale == .bp ? " bp" : scale == .percent ? "%" : ""
    return String(format: "%.*f", digits, v) + suffix
  }

  // Moving the pointer backwards still measures from the earlier date. Raw
  // price changes are never called returns. Drawdowns change in points.
  func delta(_ line: Line, from a: Int, to b: Int) -> String {
    guard let x = line.values[min(a, b)], let y = line.values[max(a, b)] else { return "—" }
    let change: Double
    let unit: String
    if scale == .price {
      guard x > 0 else { return "—" }
      change = 100 * (y / x - 1)
      unit = "%"
    } else if compounded == true {
      guard x > -100 else { return "—" }
      change = (y - x) * 100 / (100 + x)
      unit = "%"
    } else {
      change = y - x
      unit = scale == .bp ? " bp" : scale == .yuan ? " 元" : " 个百分点"
    }
    guard change.isFinite else { return "—" }
    return String(format: "%+.2f", change) + unit
  }
}

@MainActor
final class ChartWindow: NSWindowController, NSWindowDelegate {
  let graph: ChartView
  var onClose: (() -> Void)?

  init(_ data: ChartSnapshot, relativeTo desk: NSWindow, greenUp: Bool, offset: Int) {
    let space = desk.screen?.visibleFrame ?? desk.frame
    let area = NSRect(
      x: 0, y: 0, width: min(970, space.width * 0.78), height: min(610, space.height * 0.75))
    let w = NSWindow(
      contentRect: area, styleMask: [.titled, .closable, .miniaturizable, .resizable],
      backing: .buffered, defer: false)
    graph = ChartView(frame: area, data: data, greenUp: greenUp)
    super.init(window: w)
    w.isReleasedWhenClosed = false
    w.tabbingMode = .disallowed
    w.isRestorable = false
    w.title = data.title + "  ·  快照"
    #if QA_PREVIEW
      w.title += "  ·  开发预览"
    #endif
    w.appearance = desk.appearance
    w.titlebarAppearsTransparent = true
    w.backgroundColor = .textBackgroundColor
    w.contentView = graph
    w.contentMinSize = NSSize(width: 540, height: 392)
    w.delegate = self
    let nudge = CGFloat(offset % 6) * 21
    var frame = w.frame
    frame.origin = NSPoint(
      x: desk.frame.midX - frame.width / 2 + nudge, y: desk.frame.midY - frame.height / 2 - nudge)
    frame.origin.x = max(space.minX, min(frame.origin.x, space.maxX - frame.width))
    frame.origin.y = max(space.minY, min(frame.origin.y, space.maxY - frame.height))
    w.setFrame(frame, display: false)
    w.makeFirstResponder(graph)
  }
  required init?(coder: NSCoder) { fatalError() }
  func windowWillClose(_ notification: Notification) { onClose?() }
}
