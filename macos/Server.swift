import Foundation

/// Only a URL produced by our own launcher, carried in an anonymous pipe.
/// The private fragment never appears in the command line, defaults or a log.
struct LocalSession {
  let url: URL

  init?(_ line: String) {
    guard let token = line.split(whereSeparator: \.isWhitespace).last,
      let url = URL(string: String(token)), url.scheme == "http",
      url.host == "127.0.0.1", url.user == nil, url.password == nil,
      let port = url.port, (1...65535).contains(port), url.path == "/",
      url.query == nil, let fragment = url.fragment,
      fragment.range(of: "^access=[A-Za-z0-9_-]{43}$", options: .regularExpression) != nil
    else { return nil }
    self.url = url
  }

  func allows(_ target: URL) -> Bool {
    target.scheme == "http" && target.host == "127.0.0.1" && target.port == url.port
      && target.user == nil && target.password == nil && target.path == "/"
  }
}

@MainActor
final class LocalServer {
  static let separateBook =
    !(ProcessInfo.processInfo.environment["QUANTAGENT_HOME"] ?? "").isEmpty
  private let task = Process()
  private let lifetime = Pipe()
  private var pending = Data()
  private(set) var session: LocalSession?
  private(set) var owned = false
  private var stopping = false
  var onReady: ((LocalSession) -> Void)?
  var onFailure: (() -> Void)?

  func start() throws {
    guard let folder = Bundle.main.object(forInfoDictionaryKey: "QuantAgentProject") as? String
    else { throw CocoaError(.fileNoSuchFile) }
    let root = URL(fileURLWithPath: folder, isDirectory: true)
    task.currentDirectoryURL = root
    task.executableURL = root.appendingPathComponent("start")
    task.arguments = Self.separateBook ? ["--port", "0", "--print-url"] : ["--print-url"]
    #if QA_PREVIEW
      task.executableURL = root.appendingPathComponent(".venv/bin/python")
      task.arguments = ["-m", "scripts.develop", "--print-url"]
      if ProcessInfo.processInfo.environment["QA_DEVELOP_MARKET"] == "sample" {
        task.arguments?.append("--sample")
      }
    #elseif QA_SMOKE
      // Tests run the real Python server with a fresh private home and an
      // ephemeral port. Never fall back to an installed user's database.
      guard let dir = ProcessInfo.processInfo.environment["QUANTAGENT_HOME"],
        FileManager.default.fileExists(atPath: dir + "/.qa-smoke")
      else { throw CocoaError(.fileReadNoPermission) }
    #endif
    let pipe = Pipe()
    // Only the app holds the write end. Even a forced quit delivers EOF
    // to the service this window launched, without affecting a reused server.
    var environment = ProcessInfo.processInfo.environment
    environment["QUANTAGENT_WINDOW_PIPE"] = "1"
    task.environment = environment
    task.standardInput = lifetime
    task.standardOutput = pipe
    #if !QA_PREVIEW
      task.standardError = FileHandle.nullDevice
    #endif
    pipe.fileHandleForReading.readabilityHandler = { [weak self] handle in
      let data = handle.availableData
      if data.isEmpty { handle.readabilityHandler = nil }
      DispatchQueue.main.async { self?.receive(data) }
    }
    try task.run()
  }

  private func receive(_ block: Data) {
    guard !stopping else { return }
    if block.isEmpty {
      if session == nil || owned { onFailure?() }
      return
    }
    guard session == nil else { return }
    pending.append(block)
    while let end = pending.firstIndex(of: 10) {
      let line = String(decoding: pending[..<end], as: UTF8.self)
      pending.removeSubrange(...end)
      // The lock owner announces its bound port before the handoff.
      // A second launch only reports the existing session and exits.
      if line.hasPrefix("QuantAgent · 个人工作台 · 127.0.0.1:") { owned = true }
      guard line.hasPrefix("私人启动链接"), let ready = LocalSession(line) else { continue }
      pending.removeAll()
      session = ready
      onReady?(ready)
      return
    }
    if pending.count > 16384 { pending.removeAll() }
  }

  func stop() {
    stopping = true
    try? lifetime.fileHandleForWriting.close()
    if task.isRunning && !owned { task.terminate() }
    #if QA_PREVIEW
      if task.isRunning { task.waitUntilExit() }
    #endif
  }
}
