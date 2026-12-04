import { defineConfig, devices } from "@playwright/test";

/**
 * 端到端与浏览器检查。默认先构建再用 vite preview 起生产服务器。
 * 本地若 Playwright 自带的浏览器版本不匹配，可用 PW_CHROMIUM_PATH 指定已安装的 Chromium。
 * 视觉回归（@visual）只在 VISUAL=1 时运行：截图基线依赖字体渲染，跨机器需要各自生成。
 * 研发记录的证据采集（@evidence）只在设置 EVIDENCE（如 before / after）时运行，见 docs/ui-layout-fix.md。
 */
const executablePath = process.env.PW_CHROMIUM_PATH || undefined;
const baseURL = process.env.PW_BASE_URL ?? "http://localhost:4173";
const useWebKit = process.env.PW_BROWSER === "webkit";
const chromiumProjects = [
  { name: "desktop", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 }, launchOptions: { executablePath } } },
  { name: "mobile", use: { ...devices["Pixel 7"], viewport: { width: 390, height: 844 }, launchOptions: { executablePath } } },
];
const webkitProjects = [
  { name: "webkit-desktop", use: { ...devices["Desktop Safari"], viewport: { width: 1440, height: 900 } } },
  { name: "webkit-mobile", use: { ...devices["iPhone 13"], viewport: { width: 390, height: 844 } } },
];
const optIn = [
  ["VISUAL", "@visual"],
  ["EVIDENCE", "@evidence"],
].filter(([env]) => !process.env[env!]);

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  expect: { timeout: 10_000, toHaveScreenshot: { maxDiffPixelRatio: 0.01 } },
  fullyParallel: true,
  workers: process.env.CI ? 2 : 2,
  reporter: process.env.CI
    ? [["list"], ["html", { open: "never" }], ...(process.env.PLAYWRIGHT_JSON_OUTPUT_FILE ? [["json"] as const] : [])]
    : "list",
  grepInvert: optIn.length ? new RegExp(optIn.map(([, tag]) => tag).join("|")) : undefined,
  use: {
    baseURL,
    trace: "retain-on-failure",
  },
  projects: useWebKit ? webkitProjects : chromiumProjects,
  webServer: process.env.PW_BASE_URL
    ? undefined
    : {
        command: "pnpm build && pnpm preview",
        url: baseURL,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
});
