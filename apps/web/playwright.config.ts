import { defineConfig, devices } from "@playwright/test";

/**
 * 端到端与浏览器检查。默认先构建再用 vite preview 起生产服务器。
 * 本地若 Playwright 自带的浏览器版本不匹配，可用 PW_CHROMIUM_PATH 指定已安装的 Chromium。
 * 视觉回归（@visual）只在 VISUAL=1 时运行：截图基线依赖字体渲染，跨机器需要各自生成。
 */
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 2,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  grepInvert: process.env.VISUAL ? undefined : /@visual/,
  use: {
    baseURL: "http://localhost:4173",
    trace: "retain-on-failure",
    launchOptions: { executablePath },
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } } },
    { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, launchOptions: { executablePath } } },
  ],
  webServer: {
    command: "pnpm build && pnpm preview",
    url: "http://localhost:4173",
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
