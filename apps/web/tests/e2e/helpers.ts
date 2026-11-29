import { expect, type Page } from "@playwright/test";

export const ROUTES = [
  "/",
  "/learn/prep",
  "/learn/day1",
  "/learn/day2",
  "/learn/day3",
  "/learn/day4",
  "/learn/day5",
  "/learn/day6",
  "/learn/day7",
  "/lab",
  "/lab/tensor",
  "/lab/gradient",
  "/lab/softmax",
  "/lab/attention",
  "/lab/moe",
  "/lab/loop",
  "/lab/architecture",
  "/lab/ablation",
  "/workbench",
  "/assessment",
  "/references",
];

/** 打开页面并收集控制台错误；等待水合完成（Base UI 控件出现 data-* 状态）。 */
export async function open(page: Page, path: string) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.readyState === "complete");
  return errors;
}

export async function expectNoHorizontalScroll(page: Page) {
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
  expect(sw, "页面不应横向滚动").toBeLessThanOrEqual(w);
}
