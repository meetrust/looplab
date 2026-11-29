import { expect, test } from "@playwright/test";
import { open } from "./helpers";

test("FIG.01 切换口径：数字与 PyTorch 计数、每 token 执行量一致，各段之和等于合计", async ({ page }) => {
  await open(page, "/");
  const fig = page.getByRole("figure", { name: /参考模型/ });
  const read = async () => {
    const parts = await fig.locator(".flow-num .sr-only").allTextContents();
    const total = await fig.locator(".flow-total .sr-only").textContent();
    const n = (s: string | null) => Number((s ?? "").replaceAll(",", ""));
    return { sum: parts.reduce((a, s) => a + n(s), 0), total: n(total) };
  };
  expect(await read()).toEqual({ sum: 8_396_034, total: 8_396_034 });
  await fig.getByRole("tab", { name: "每 token 执行" }).click();
  await expect(fig.locator(".flow-total .sr-only")).toHaveText("7,350,530");
  expect(await read()).toEqual({ sum: 7_350_530, total: 7_350_530 });
});

test("首屏四个指标卡同高，打开实验后计数更新", async ({ page }) => {
  await open(page, "/");
  const heights = await page.locator(".kpi").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height)));
  expect(new Set(heights).size).toBe(1);
  await expect(page.locator(".kpi").filter({ hasText: "LABS" })).toContainText("打开过 0 / 8 个实验页");
  await open(page, "/lab/moe");
  await open(page, "/");
  await expect(page.locator(".kpi").filter({ hasText: "LABS" })).toContainText("打开过 1 / 8 个实验页");
  await expect(page.locator(".lab-card", { hasText: "MoE Routing Lab" })).toContainText("打开过");
});
