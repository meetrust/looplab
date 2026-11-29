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

// 关卡：作答中（预测–实验–解释题）与交卷后的结果页也要零违规
for (const theme of ["night", "day"] as const) {
  test(`axe 零违规：关卡作答与结果（${theme}）`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
    await open(page, "/learn/day3");
    const sec = page.locator("#s-checkpoint");
    await sec.getByRole("button", { name: "开始关卡" }).click();
    await sec.getByRole("button", { name: /第 7 题/ }).click();
    const card = sec.locator(".step-pane .qcard");
    await card.locator('.pee input[inputmode="decimal"]').fill("2");
    await card.getByRole("button", { name: "锁定预测" }).click();
    const rules = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];
    const run = async () =>
      (await new AxeBuilder({ page }).include("#s-checkpoint").withTags(rules).exclude(".katex-html").analyze()).violations.map(
        (v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`,
      );
    expect(await run()).toEqual([]);
    // 直接写入一份交卷草稿再提交：用页面上的交卷按钮
    await page.evaluate(() => {
      const raw = JSON.parse(localStorage.getItem("looplab:progress") ?? "{}");
      raw.checkpoints.day3.draft = null;
      raw.checkpoints.day3.runs = [
        {
          at: "2026-11-29T10:00:00.000Z",
          seed: 7,
          points: 1,
          max: 18,
          results: [
            {
              id: "d3-p1",
              seed: 1,
              answer: { kind: "choice", choice: 0 },
              confidence: "sure",
              correct: false,
              credit: 0,
              points: 0,
              max: 1,
              tags: ["causal-mask"],
            },
            {
              id: "d3-heads-params",
              seed: 2,
              answer: { kind: "choice", choice: 2 },
              confidence: "sure",
              correct: true,
              credit: 1,
              points: 1,
              max: 1,
              tags: [],
            },
          ],
        },
      ];
      localStorage.setItem("looplab:progress", JSON.stringify(raw));
    });
    await page.reload({ waitUntil: "networkidle" });
    await sec.locator(".cp-item-t").first().click();
    await expect(sec.locator(".cp-review .qfeedback")).toBeVisible();
    expect(await run()).toEqual([]);
    await open(page, "/");
    const heat = (await new AxeBuilder({ page }).include(".mastery-heat").withTags(rules).analyze()).violations.map((v) => v.id);
    expect(heat).toEqual([]);
  });
}
