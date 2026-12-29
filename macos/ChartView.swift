import Cocoa

/// An inspectable, non-modal chart. The cursor, measurement and zoom live
/// only in this window and cannot change the plan or the source workspace.
@MainActor
final class ChartView: NSView {
  let data: ChartSnapshot
  private let greenUp: Bool
  private(set) var visible: ClosedRange<Int>
  private(set) var cursor: Int
  private var anchor: Int?
  private var pinned = false
  private var tracking: NSTrackingArea?
  private let zoom = NSButton(title: "放大选区", target: nil, action: nil)
  private let reset = NSButton(title: "复原", target: nil, action: nil)

  override var isFlipped: Bool { true }
  override var acceptsFirstResponder: Bool { true }
  private var columns: Int { max(2, min(data.lines.count, Int((bounds.width - 44) / 166))) }
  private var full: ClosedRange<Int> { 0...(data.days.count - 1) }
  private var measurement: Int? { anchor == cursor ? nil : anchor }
  private var plot: NSRect {
    let top = 44 + CGFloat((data.lines.count + columns - 1) / columns) * 49
    let right: CGFloat = data.scale == .yuan ? 104 : 86
    return NSRect(
      x: 24, y: top, width: max(1, bounds.width - 24 - right),
      height: max(1, bounds.height - top - 80))
  }
  private var date: String {
    guard let a = measurement else { return data.days[cursor] }
    return data.days[min(a, cursor)] + " 至 " + data.days[max(a, cursor)]
  }
  private var info: String {
    if measurement != nil {
      if data.scale == .price { return "未复权价格变化 · 不计分红" }
      if data.compounded == true { return "区间收益" }
      return "区间变化"
    }
    return data.note
  }
  private func reading(_ line: ChartSnapshot.Line) -> String {
    if let a = measurement { return data.delta(line, from: a, to: cursor) }
    return data.display(line.values[cursor], line.digits)
  }
  private var quantity: String {
    guard let volume = data.volume, let unit = data.volumeUnit else { return "" }
    guard let v = volume[cursor] else { return "成交量 —" }
    let label = data.estimated?[cursor] == true ? "成交量约 " : "成交量 "
    let factor: Double = v >= 1e8 ? 1e8 : v >= 1e4 ? 1e4 : 1
    return label + String(format: factor == 1 ? "%.0f" : "%.2f", v / factor)
      + (factor == 1e8 ? " 亿" : factor == 1e4 ? " 万" : " ") + unit
  }

  init(frame: NSRect, data: ChartSnapshot, greenUp: Bool) {
    self.data = data
    self.greenUp = greenUp
    self.visible = 0...(data.days.count - 1)
    self.cursor = data.days.count - 1
    super.init(frame: frame)
    for button in [zoom, reset] {
      button.target = self
      button.bezelStyle = .rounded
      button.controlSize = .small
      button.sizeToFit()
      addSubview(button)
    }
    zoom.action = #selector(enlarge)
    reset.action = #selector(restore)
    setAccessibilityElement(true)
    setAccessibilityRole(.slider)
    setAccessibilityLabel(data.title + " · 图表快照")
    setAccessibilityHelp("方向键逐日查看，按住 Shift 框选，回车放大，Escape 清除选区或复原。")
    update()
  }
  required init?(coder: NSCoder) { fatalError() }

  override func layout() {
    super.layout()
    reset.setFrameOrigin(NSPoint(x: bounds.width - 22 - reset.frame.width, y: bounds.height - 34))
    zoom.setFrameOrigin(NSPoint(x: reset.frame.minX - 6 - zoom.frame.width, y: bounds.height - 34))
  }
  override func updateTrackingAreas() {
    super.updateTrackingAreas()
    if let tracking { removeTrackingArea(tracking) }
    let area = NSTrackingArea(
      rect: .zero,
      options: [.activeInKeyWindow, .inVisibleRect, .mouseMoved, .mouseEnteredAndExited],
      owner: self, userInfo: nil)
    addTrackingArea(area)
    tracking = area
  }
  override func resetCursorRects() { addCursorRect(plot, cursor: .crosshair) }

  private func update() {
    zoom.isEnabled = measurement != nil
    reset.isEnabled = visible != full || pinned
    needsDisplay = true
    setAccessibilityMinValue(visible.lowerBound)
    setAccessibilityMaxValue(visible.upperBound)
    setAccessibilityValue(cursor)
    let description = [date, info] + data.lines.map { $0.name + " " + reading($0) } + [quantity]
    setAccessibilityValueDescription(description.filter { !$0.isEmpty }.joined(separator: "，"))
  }
  private func locate(_ event: NSEvent) -> Int {
    let ratio = (convert(event.locationInWindow, from: nil).x - plot.minX) / plot.width
    return visible.lowerBound + Int((max(0, min(1, ratio)) * CGFloat(visible.count - 1)).rounded())
  }
  override func mouseMoved(with event: NSEvent) {
    guard !pinned else { return }
    let next =
      plot.contains(convert(event.locationInWindow, from: nil)) ? locate(event) : visible.upperBound
    if cursor != next {
      cursor = next
      update()
    }
  }
  override func mouseExited(with event: NSEvent) {
    if !pinned {
      cursor = visible.upperBound
      update()
    }
  }
  override func mouseDown(with event: NSEvent) {
    guard plot.contains(convert(event.locationInWindow, from: nil)) else { return }
    window?.makeFirstResponder(self)
    if event.clickCount == 2 {
      restore()
      return
    }
    let next = locate(event)
    let extend = event.modifierFlags.contains(.shift)
    anchor = extend ? anchor ?? cursor : next
    cursor = next
    pinned = true
    update()
  }
  override func mouseDragged(with event: NSEvent) {
    if pinned {
      cursor = locate(event)
      update()
    }
  }
  private func move(_ day: Int, extend: Bool = false) {
    anchor = extend ? anchor ?? cursor : nil
    pinned = true
    cursor = min(visible.upperBound, max(visible.lowerBound, day))
    update()
    NSAccessibility.post(element: self, notification: .valueChanged)
  }
  override func accessibilityPerformIncrement() -> Bool {
    move(cursor + 1)
    return true
  }
  override func accessibilityPerformDecrement() -> Bool {
    move(cursor - 1)
    return true
  }
  override func keyDown(with event: NSEvent) {
    let extend = event.modifierFlags.contains(.shift)
    switch event.keyCode {
    case 123, 124:
      let left = event.keyCode == 123
      let step = event.modifierFlags.contains(.option) ? 10 : 1
      let n =
        event.modifierFlags.contains(.command)
        ? (left ? visible.lowerBound : visible.upperBound) : cursor + (left ? -step : step)
      move(n, extend: extend)
    case 115: move(visible.lowerBound, extend: extend)
    case 119: move(visible.upperBound, extend: extend)
    case 36, 76: enlarge()
    case 53:
      if pinned { clear() } else { restore() }
    default: super.keyDown(with: event)
    }
  }
  private func clear() {
    anchor = nil
    pinned = false
    cursor = visible.upperBound
    window?.makeFirstResponder(self)
    update()
  }
  @objc private func restore() {
    visible = full
    clear()
  }
  @objc private func enlarge() {
    guard let a = measurement else { return }
    visible = min(a, cursor)...max(a, cursor)
    clear()
  }

  private func text(
    _ label: String, _ rect: NSRect, size: CGFloat = 12, color: NSColor = .secondaryLabelColor,
    weight: NSFont.Weight = .regular, alignment: NSTextAlignment = .left
  ) {
    guard rect.width > 0 else { return }
    let style = NSMutableParagraphStyle()
    style.lineBreakMode = .byTruncatingTail
    style.alignment = alignment
    label.draw(
      in: rect,
      withAttributes: [
        .font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight),
        .foregroundColor: color, .paragraphStyle: style,
      ])
  }
  private let colors: [NSColor] = [
    .systemBlue, .systemOrange, .systemPurple, .systemTeal, .systemPink, .systemIndigo,
    .systemBrown, .systemGray,
  ]

  override func draw(_ dirtyRect: NSRect) {
    NSColor.textBackgroundColor.setFill()
    dirtyRect.fill()
    let range = visible
    let box = plot
    let measuring = measurement != nil
    let dateWidth: CGFloat = measuring ? 245 : 114
    text(
      date, NSRect(x: 24, y: 8, width: dateWidth, height: 22), size: 15, color: .labelColor,
      weight: .semibold)
    text(
      info, NSRect(x: 24 + dateWidth, y: 10, width: bounds.width - dateWidth - 48, height: 20),
      alignment: .right)
    let w = (bounds.width - 40) / CGFloat(columns)
    for (i, line) in data.lines.enumerated() {
      let x = 24 + CGFloat(i % columns) * w
      let y = 37 + CGFloat(i / columns) * 49
      let dot = NSBezierPath(ovalIn: NSRect(x: x, y: y + 5, width: 8, height: 8))
      colors[i].setFill()
      dot.fill()
      text(line.name, NSRect(x: x + 14, y: y, width: w - 22, height: 18), size: 13, weight: .medium)
      text(
        reading(line), NSRect(x: x, y: y + 16, width: w - 8, height: 25), size: w < 186 ? 16 : 18,
        color: .labelColor, weight: .semibold)
    }

    let amounts = data.volume?[range].compactMap { $0 }.max() ?? 0
    let height = amounts > 0 ? max(20, box.height * 0.14) : 0
    let main = NSRect(
      x: box.minX, y: box.minY, width: box.width,
      height: box.height - height - (height > 0 ? 13 : 0))
    var low = Double.infinity
    var high = -Double.infinity
    for line in data.lines {
      for case let v? in line.values[range] {
        low = min(v, low)
        high = max(v, high)
      }
    }
    if let candles = data.ohl {
      for row in candles[range] {
        low = min(row[2], low)
        high = max(row[1], high)
      }
    }
    guard low.isFinite, high.isFinite else {
      text("选区内没有可用观测值", main, alignment: .center)
      text("双击或按 Esc 复原", NSRect(x: 24, y: bounds.height - 32, width: 240, height: 19))
      return
    }
    if data.scale == .bp || data.compounded == true {
      low = min(0, low)
      high = max(0, high)
    }
    let pad = max(0.0001, abs(high) * 0.00075, (high - low) * 0.04)
    let unit = (high - low + 2 * pad) / Double(max(2, min(6, Int(main.height / 54))))
    let power = pow(10, floor(log10(unit)))
    let step =
      ([1.0, 1.5, 2.0, 2.5, 3.0, 4.0, 5.0, 7.5, 10.0].first { $0 * power >= unit } ?? 10.0) * power
    low -= pad
    high += pad
    let left = range.lowerBound
    let gap = main.width / CGFloat(range.count - 1)
    func x(_ day: Int) -> CGFloat { main.minX + CGFloat(day - left) * gap }
    func y(_ v: Double) -> CGFloat { main.minY + CGFloat((high - v) / (high - low)) * main.height }
    if let a = measurement {
      NSColor.systemBlue.withAlphaComponent(0.09).setFill()
      NSRect(x: x(min(a, cursor)), y: box.minY, width: abs(x(a) - x(cursor)), height: box.height)
        .fill()
    }
    let ticks = min(range.count, max(2, Int(main.width / 113) + 1))
    for j in 0..<ticks {
      let i = left + Int((Double(j * (range.count - 1)) / Double(ticks - 1)).rounded())
      let first = j == 0
      let xx = first ? x(i) : x(i) - 42
      text(
        data.days[i], NSRect(x: xx, y: box.maxY + 10, width: 86, height: 18), size: 11.5,
        alignment: first ? .left : .center)
      NSColor.separatorColor.withAlphaComponent(0.14).setFill()
      NSRect(x: x(i), y: main.minY, width: 0.6, height: box.height).fill()
    }
    var v = ceil(low / step) * step
    let places = step >= 1 ? (step.rounded() == step ? 0 : 1) : min(6, Int(-floor(log10(step))) + 1)
    while v <= high {
      let value = abs(v) < 0.00000001 ? 0 : v
      let yy = y(value)
      NSColor.separatorColor.withAlphaComponent(value == 0 ? 0.65 : 0.27).setFill()
      NSRect(x: main.minX, y: yy, width: main.width, height: value == 0 ? 1 : 0.65).fill()
      text(
        data.display(value, places),
        NSRect(x: box.maxX + 11, y: yy - 8, width: bounds.width - box.maxX - 14, height: 17),
        size: 11.5)
      v += step
    }

    let sticks = min(11, max(0.75, gap * 0.72))
    if let amountsByDay = data.volume, amounts > 0 {
      NSColor.systemBlue.withAlphaComponent(0.32).setFill()
      for i in range {
        guard let v = amountsByDay[i], v > 0 else { continue }
        let h = height * CGFloat(v / amounts)
        NSRect(x: x(i) - sticks / 2, y: box.maxY - h, width: sticks, height: h).fill()
      }
      text(
        "成交量", NSRect(x: box.maxX + 11, y: box.maxY - height / 2 - 8, width: 64, height: 18),
        size: 11.5)
    }
    if let candles = data.ohl {
      for i in range {
        let point = candles[i]
        guard let close = data.lines[0].values[i] else { continue }
        let color: NSColor =
          close == point[0]
          ? .secondaryLabelColor : (close > point[0]) == greenUp ? .systemGreen : .systemRed
        color.setFill()
        NSRect(
          x: x(i) - 0.45, y: y(point[1]), width: 0.9, height: max(0.8, y(point[2]) - y(point[1]))
        ).fill()
        NSRect(
          x: x(i) - sticks / 2, y: y(max(close, point[0])), width: sticks,
          height: max(1, abs(y(close) - y(point[0])))
        ).fill()
      }
    }
    for (j, line) in data.lines.enumerated() {
      if j == 0 && data.ohl != nil { continue }
      let curve = NSBezierPath()
      var drawing = false
      for i in range {
        guard let value = line.values[i] else {
          drawing = false
          continue
        }
        let p = NSPoint(x: x(i), y: y(value))
        if drawing {
          curve.line(to: p)
        } else {
          curve.move(to: p)
          if i == range.upperBound || line.values[i + 1] == nil {
            colors[j].setFill()
            NSBezierPath(ovalIn: NSRect(x: p.x - 1.5, y: p.y - 1.5, width: 3, height: 3)).fill()
          }
        }
        drawing = true
      }
      if data.lines.count == 1 && !line.values[range].contains(nil) {
        let fill = curve.copy() as! NSBezierPath
        fill.line(to: NSPoint(x: main.maxX, y: main.maxY))
        fill.line(to: NSPoint(x: main.minX, y: main.maxY))
        fill.close()
        NSGradient(
          starting: colors[j].withAlphaComponent(0.18), ending: colors[j].withAlphaComponent(0.01))?
          .draw(in: fill, angle: 90)
      }
      colors[j].setStroke()
      curve.lineWidth = j == 0 ? 1.9 : 1.55
      curve.lineJoinStyle = .round
      if line.dotted == true { curve.setLineDash([4, 3], count: 2, phase: 0) }
      curve.stroke()
    }
    if cursor != range.upperBound || pinned {
      for i in [measurement, cursor].compactMap({ $0 }) {
        NSColor.secondaryLabelColor.withAlphaComponent(0.65).setFill()
        NSRect(x: x(i) - 0.5, y: box.minY, width: 1, height: box.height).fill()
      }
    }
    for (j, line) in data.lines.enumerated() {
      guard let v = line.values[cursor] else { continue }
      let point = NSBezierPath(ovalIn: NSRect(x: x(cursor) - 4, y: y(v) - 4, width: 8, height: 8))
      NSColor.textBackgroundColor.setStroke()
      point.lineWidth = 3
      point.stroke()
      colors[j].setFill()
      point.fill()
    }
    let start: CGFloat = 24
    var hint = "拖动量取区间 · 回车放大 · 双击复原"
    if let row = data.ohl?[cursor], !measuring {
      hint = zip(["开", "高", "低"], row).map { $0 + " " + data.display($1, 3) }.joined(
        separator: "    ")
    } else if measuring {
      hint = "回车放大选区 · Esc 清除"
    }
    if !quantity.isEmpty && !measuring { hint = quantity + "      " + hint }
    text(
      hint, NSRect(x: start, y: bounds.height - 31, width: zoom.frame.minX - 32, height: 17),
      size: 12)
  }
}
