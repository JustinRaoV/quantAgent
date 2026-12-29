import Cocoa
import WebKit

extension DeskWindow: WKUIDelegate, WKNavigationDelegate, WKDownloadDelegate {
  // Accept only a local, named workspace. Create it with our own credential
  // and window configuration; never forward the requested URL itself.
  func webView(
    _ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
    for action: WKNavigationAction, windowFeatures: WKWindowFeatures
  ) -> WKWebView? {
    guard action.targetFrame == nil, action.sourceFrame.isMainFrame,
      let source = action.sourceFrame.request.url, session.allows(source),
      let url = action.request.url, session.allows(url), url.fragment == nil,
      let page = [
        "markets", "allocation", "lab", "portfolios", "plans", "ledger", "research", "journal",
      ]
      .first(where: { url.query == "view=" + $0 })
    else { return nil }
    openWorkspace?(page)
    return nil
  }

  func webView(
    _ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
    decisionHandler reply: @escaping (WKNavigationActionPolicy) -> Void
  ) {
    guard let url = action.request.url else {
      reply(.cancel)
      return
    }
    if action.shouldPerformDownload, url.scheme == "blob",
      url.absoluteString.hasPrefix("blob:http://127.0.0.1:\(session.url.port!)/")
    {
      reply(.download)
    } else if session.allows(url), action.targetFrame?.isMainFrame != false {
      reply(.allow)
    } else {
      reply(.cancel)
      // Local data and credentials must never enter an external web view.
      if action.navigationType == .linkActivated,
        ["https", "http"].contains(url.scheme), url.host != nil,
        url.host != "127.0.0.1", url.host != "localhost",
        url.user == nil, url.password == nil, !url.absoluteString.contains("access=")
      {
        #if !QA_SMOKE
          NSWorkspace.shared.open(url)
        #endif
      }
    }
  }

  func webView(
    _ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
    withError error: Error
  ) {
    if (error as NSError).code != NSURLErrorCancelled && webView.url == nil {
      problem("无法打开本机服务。请重新启动工作台。")
    }
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    problem("当前窗口已停止响应。请新建窗口后继续，未保存的输入可能丢失。")
  }

  func webView(
    _ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
    initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void
  ) {
    guard let window, frame.isMainFrame else {
      completionHandler(nil)
      return
    }
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = false
    #if QA_SMOKE
      let fixture = URL(fileURLWithPath: ProcessInfo.processInfo.environment["QUANTAGENT_HOME"]!)
      completionHandler([fixture.appendingPathComponent("export-test.csv")])
    #else
      panel.beginSheetModal(for: window) { result in
        completionHandler(result == .OK ? panel.urls : nil)
      }
    #endif
  }

  func webView(
    _ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload
  ) {
    download.delegate = self
  }

  func download(
    _ download: WKDownload, decideDestinationUsing response: URLResponse,
    suggestedFilename name: String, completionHandler reply: @escaping (URL?) -> Void
  ) {
    guard let window else {
      reply(nil)
      return
    }
    let save = NSSavePanel()
    save.nameFieldStringValue = (name as NSString).lastPathComponent
    let stage = { (target: URL) in
      do {
        let dir = try FileManager.default.url(
          for: .itemReplacementDirectory, in: .userDomainMask,
          appropriateFor: target, create: true)
        self.exports[ObjectIdentifier(download)] = (dir, target)
        reply(dir.appendingPathComponent("export"))
      } catch {
        self.problem("无法写入所选位置。请检查目录权限。")
        reply(nil)
      }
    }
    #if QA_SMOKE
      stage(
        URL(fileURLWithPath: ProcessInfo.processInfo.environment["QUANTAGENT_HOME"]!)
          .appendingPathComponent("export-test.csv"))
    #else
      save.beginSheetModal(for: window) { result in
        guard result == .OK, let target = save.url else {
          reply(nil)
          return
        }
        stage(target)
      }
    #endif
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let (dir, target) = exports.removeValue(forKey: ObjectIdentifier(download)) else {
      return
    }
    let file = dir.appendingPathComponent("export")
    let fm = FileManager.default
    defer { try? fm.removeItem(at: dir) }
    do {
      try fm.setAttributes([.posixPermissions: 0o600], ofItemAtPath: file.path)
      if fm.fileExists(atPath: target.path) {
        _ = try fm.replaceItemAt(target, withItemAt: file, options: .usingNewMetadataOnly)
      } else {
        try fm.moveItem(at: file, to: target)
      }
    } catch {
      problem("导出未完成，请换一个保存位置后重试。")
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    if let (dir, _) = exports.removeValue(forKey: ObjectIdentifier(download)) {
      try? FileManager.default.removeItem(at: dir)
      problem("导出中断，请重新导出。")
    }
  }
}
