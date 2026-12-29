import Cocoa

// Display-only rows. Formatting, trading calendars, ranking and chart
// calculations stay in the same code path as the detail pane.
struct SourceRow {
  let id: String
  let title: String
  let subtitle: String
  let price: String
  let change: String
  let amountChange: String
  let valuation: String
  let studyable: Bool
  let peer: String?
  let line: [Double]

  init?(_ value: [String: Any]) {
    guard let id = value["id"] as? String, !id.isEmpty, id.count <= 120,
      let title = value["title"] as? String, title.count <= 180,
      let subtitle = value["subtitle"] as? String, subtitle.count <= 180
    else { return nil }
    self.id = id
    self.title = title
    self.subtitle = subtitle
    self.studyable = value["studyable"] as? Bool == true
    self.peer = (value["peer"] as? String).flatMap { ["同指数", "同行"].contains($0) ? $0 : nil }
    self.price = String((value["price"] as? String ?? "").prefix(20))
    self.change = String((value["change"] as? String ?? "").prefix(20))
    self.amountChange = String((value["amountChange"] as? String ?? "—").prefix(20))
    self.valuation = String((value["valuation"] as? String ?? "—").prefix(20))
    let samples = value["line"] as? [Double] ?? []
    line = samples.count <= 60 && samples.allSatisfy(\.isFinite) ? samples : []
  }

  var symbol: String? {
    id.range(of: #"^[0-9]{6}\.(SH|SZ|BJ)$"#, options: .regularExpression) != nil ? id : nil
  }
}

private final class Sparkline: NSView {
  var samples: [Double] = [] { didSet { needsDisplay = true } }
  var tint: NSColor = .labelColor { didSet { needsDisplay = true } }

  override func draw(_ dirtyRect: NSRect) {
    guard samples.count > 1, let lo = samples.min(), let hi = samples.max() else { return }
    let rect = bounds.insetBy(dx: 1, dy: 1)
    let trace = NSBezierPath()
    for (index, value) in samples.enumerated() {
      let p = NSPoint(
        x: rect.minX + rect.width * Double(index) / Double(samples.count - 1),
        y: hi > lo ? rect.minY + rect.height * (value - lo) / (hi - lo) : rect.midY)
      if index == 0 { trace.move(to: p) } else { trace.line(to: p) }
    }
    trace.lineJoinStyle = .round
    trace.lineWidth = 1.25
    tint.setStroke()
    trace.stroke()
    trace.line(to: NSPoint(x: rect.maxX, y: rect.minY))
    trace.line(to: NSPoint(x: rect.minX, y: rect.minY))
    trace.close()
    tint.withAlphaComponent(0.085).setFill()
    trace.fill()
  }
}

// NSVisualEffectView can turn a layer-backed label's background gray.
// Draw the change with an opaque, high-contrast fill and an explicit sign.
private final class ChangeBadge: NSTextField {
  var fill: NSColor = .darkGray { didSet { needsDisplay = true } }
  override var allowsVibrancy: Bool { false }
  override func resetCursorRects() {
    super.resetCursorRects()
    addCursorRect(bounds, cursor: .pointingHand)
  }
  override func draw(_ dirtyRect: NSRect) {
    fill.setFill()
    NSBezierPath(roundedRect: bounds, xRadius: 5, yRadius: 5).fill()
    super.draw(dirtyRect)
  }
}

enum QuoteMetric: Int, CaseIterable {
  case percent, amount, valuation
  var label: String {
    switch self {
    case .percent: return "涨跌幅"
    case .amount: return "涨跌额"
    case .valuation: return "ETF 参考折溢价与股票市盈率"
    }
  }
  func text(_ row: SourceRow) -> String {
    switch self {
    case .percent: return row.change
    case .amount: return row.amountChange
    case .valuation: return row.valuation
    }
  }
  var next: Self { Self(rawValue: rawValue + 1) ?? .percent }
}

final class QuoteCell: NSTableCellView {
  static let reuse = NSUserInterfaceItemIdentifier("Security")
  private let name = NSTextField(labelWithString: "")
  private let symbol = NSTextField(labelWithString: "")
  private let value = NSTextField(labelWithString: "")
  private let delta = ChangeBadge(labelWithString: "")
  private let badge = NSImageView()
  private let spark = Sparkline()
  private var direction: NSColor = .secondaryLabelColor
  private var change: NSColor = .secondaryLabelColor
  private var favourite = false
  private var marked = false
  private var quote = false

  override init(frame: NSRect) {
    super.init(frame: frame)
    identifier = Self.reuse
    name.font = .systemFont(ofSize: 14, weight: .semibold)
    symbol.font = .systemFont(ofSize: 11.5)
    value.font = .monospacedDigitSystemFont(ofSize: 14.5, weight: .semibold)
    delta.font = .monospacedDigitSystemFont(ofSize: 11.5, weight: .semibold)
    delta.alignment = .center
    value.alignment = .right
    for label in [name, symbol, value, delta] {
      label.lineBreakMode = .byTruncatingTail
      label.maximumNumberOfLines = 1
      label.setAccessibilityElement(false)
      addSubview(label)
    }
    addSubview(spark)
    addSubview(badge)
    setAccessibilityElement(true)
    setAccessibilityRole(.group)
  }

  required init?(coder: NSCoder) { fatalError() }

  var badgeFrame: NSRect { delta.frame }

  func configure(
    _ row: SourceRow, quote: Bool, marked: Bool, favourite: Bool, greenUp: Bool, metric: QuoteMetric
  ) {
    self.quote = quote
    self.favourite = favourite
    self.marked = marked
    let up: NSColor = greenUp ? .systemGreen : .systemRed
    let down: NSColor = greenUp ? .systemRed : .systemGreen
    name.stringValue = row.title
    symbol.stringValue = row.subtitle
    value.stringValue = row.price
    let display = quote ? metric.text(row) : ""
    delta.stringValue = display
    change =
      display.hasPrefix("+") ? up : display.hasPrefix("-") ? down : .secondaryLabelColor
    spark.samples = row.line
    if let last = row.line.last, let first = row.line.first, last != first {
      direction = last > first ? up : down
    } else {
      direction = .secondaryLabelColor
    }
    badge.image =
      marked || favourite
      ? NSImage(
        systemSymbolName: marked ? "checkmark.circle.fill" : "star.fill",
        accessibilityDescription: nil) : nil
    let label = [
      row.title, row.subtitle, row.price, quote ? metric.label + " " + display : "",
      favourite ? "自选" : "", marked ? "已对比" : "",
    ]
    .filter { !$0.isEmpty }.joined(separator: "，")
    setAccessibilityLabel(label)
    toolTip = quote ? label + "。点按右下数值切换到" + metric.next.label : label
    colors()
    needsLayout = true
  }

  private func colors() {
    let selected = backgroundStyle == .emphasized
    let ink: NSColor = selected ? .alternateSelectedControlTextColor : .labelColor
    name.textColor = ink
    symbol.textColor = selected ? ink.withAlphaComponent(0.87) : .secondaryLabelColor
    value.textColor = ink
    // Keep signs legible in either accent colour and in both appearances.
    delta.textColor = .white
    spark.tint = selected ? ink : direction
    badge.contentTintColor = selected ? ink : (marked ? .controlAccentColor : .systemOrange)
    delta.fill =
      change == NSColor.systemRed
      ? NSColor(srgbRed: 0.79, green: 0.16, blue: 0.21, alpha: 1)
      : change == NSColor.systemGreen
        ? NSColor(srgbRed: 0.01, green: 0.48, blue: 0.31, alpha: 1) : NSColor.darkGray
  }
  override var backgroundStyle: NSView.BackgroundStyle { didSet { colors() } }
  override func viewDidChangeEffectiveAppearance() {
    super.viewDidChangeEffectiveAppearance()
    colors()
  }

  override func layout() {
    super.layout()
    let width = bounds.width
    let center = (bounds.height / 2).rounded()
    let numbers =
      quote
      ? max(66, ceil(max(value.intrinsicContentSize.width, delta.intrinsicContentSize.width + 9)))
      : 0
    let show = quote && width > 241 && spark.samples.count > 1
    let graph: CGFloat = show ? min(82, (width * 0.213).rounded()) : 0
    let label = max(40, width - numbers - graph - (show ? 21 : 10))
    let inset: CGFloat = marked || favourite ? 17 : 0
    name.frame = NSRect(x: 1, y: center + 1, width: label, height: 19)
    badge.frame = NSRect(x: 2, y: center - 16, width: 12, height: 13)
    symbol.frame = NSRect(x: 1 + inset, y: center - 19, width: label - inset, height: 16)
    spark.frame = NSRect(x: width - numbers - graph - 11, y: center - 12, width: graph, height: 24)
    spark.isHidden = !show
    value.isHidden = !quote
    delta.isHidden = !quote
    value.frame = NSRect(x: width - numbers - 2, y: center + 1, width: numbers, height: 19)
    delta.frame = NSRect(x: width - numbers - 2, y: center - 20, width: numbers, height: 18)
  }
}
