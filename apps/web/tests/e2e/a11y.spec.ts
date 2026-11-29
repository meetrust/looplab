import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { open } from "./helpers";

const PAGES = [
  "/",
  "/learn/day3",
  "/learn/day5",
  "/lab",
  "/lab/moe",
  "/lab/loop",
  "/lab/architecture",
  "/workbench",
  "/assessment",
  "/references",
];

for (const path of PAGES) {
  for (const theme of ["night", "day"] as const) {
    test(`axe 零违规：${path}（${theme}）`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
      await open(page, path);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
        .exclude(".katex-html")
        .analyze();
      const summary = result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
      expect(summary).toEqual([]);
    });
  }
}

// 题卡展开提示、给出判定与误区卡之后的状态也要零违规
for (const theme of ["night", "day"] as const) {
  test(`axe 零违规：题卡判定后（${theme}）`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
    await open(page, "/learn/day3");
    const shape = page.locator(".qcard", { hasText: "SHAPE" });
    await shape.getByRole("button", { name: /看第 1 级提示/ }).click();
    await shape.getByLabel("形状").fill("(2, 5, 4, 4)");
    await shape.getByRole("radio", { name: "有把握" }).click();
    await shape.getByRole("button", { name: "核对答案" }).click();
    const bug = page.locator(".qcard", { hasText: "BUG" });
    await bug.getByRole("radio").nth(1).click();
    await bug.locator(".bug").getByRole("radio").nth(5).click();
    await bug.getByRole("radio", { name: "猜的" }).click();
    await bug.getByRole("button", { name: "核对答案" }).click();
    await expect(bug.getByRole("status")).toBeVisible();
    await expect(shape.locator(".myth-card")).toBeVisible();
    const result = await new AxeBuilder({ page })
      .include(".qcard")
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
      .exclude(".katex-html")
      .analyze();
    const summary = result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
    expect(summary).toEqual([]);
  });
}
