import { defineConfig } from "@playwright/test"

// WKWebView is the engine in the optional Mac window. Its Playwright build
// uses its own binary, without the browser channel used for desktop Chrome.
const webkit = process.env.QA_BROWSER_ENGINE === "webkit"

export default defineConfig({
  testDir: "tests",
  forbidOnly: true,
  timeout: webkit ? 55000 : 30000,
  workers: 1,
  reporter: "list",
  use: {
    actionTimeout: webkit ? 10000 : 4500,
    browserName: webkit ? "webkit" : "chromium",
    channel: webkit ? undefined : process.env.QA_BROWSER_CHANNEL || "chrome",
    headless: true,
    locale: "zh-CN",
    viewport: { width: 1366, height: 880 },
    trace: "off",
    screenshot: "off",
    video: "off",
  },
})
