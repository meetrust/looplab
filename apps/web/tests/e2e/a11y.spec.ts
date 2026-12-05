import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { open, settleAnimations } from "./helpers";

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

test("页眉品牌链接的可访问名称包含可见标签", async ({ page }) => {
  await open(page, "/");
  const brand = page.getByRole("banner").locator(".brand");
  const result = await new AxeBuilder({ page }).withRules(["label-content-name-mismatch"]).include("header .brand").analyze();
  await test.info().attach("brand-axe", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result.violations).toEqual([]);
  await expect(brand).toHaveAccessibleName("LOOPLAB 交互式 LLM 工程实验室");
});

test("代码横向溢出随字体度量变化时仍可键盘访问", async ({ page, browserName }) => {
  await open(page, "/learn/day3");
  const block = page.locator(".term").filter({ has: page.locator(".lbl", { hasText: /^RMSNorm$/ }) });
  const scroller = block.locator(":scope > div").last();
  const overflow = () => scroller.evaluate((el) => el.scrollWidth - el.clientWidth);
  await scroller.evaluate((el) => {
    el.style.width = "240px";
    el.querySelector("code")!.style.letterSpacing = "-1em";
  });
  await expect.poll(overflow).toBe(0);
  await expect(scroller).not.toHaveAttribute("tabindex", "0");
  // 模拟字体替换后字宽变化，滚动区自己的边框盒宽度不变。
  await scroller.locator("code").evaluate((code) => (code.style.letterSpacing = "0.5em"));
  await expect.poll(overflow).toBeGreaterThan(0);
  await expect(scroller).toHaveAttribute("tabindex", "0");
  await expect(scroller).toHaveAccessibleName("代码：python/src/looplab/norm.py · rmsnorm");
  await block.getByRole("button", { name: "复制代码" }).focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(scroller).toBeFocused();
});

for (const path of PAGES) {
  for (const theme of ["night", "day"] as const) {
    test(`axe 零违规：${path}（${theme}）`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
      await open(page, path);
      await settleAnimations(page);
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
    await settleAnimations(page);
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
    await card.locator(".pee .num-field input").fill("2");
    await card.getByRole("button", { name: "锁定预测" }).click();
    const rules = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];
    const run = async () => {
      await settleAnimations(page);
      const r = await new AxeBuilder({ page }).include("#s-checkpoint").withTags(rules).exclude(".katex-html").analyze();
      return r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
    };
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
    await settleAnimations(page);
    const heat = (await new AxeBuilder({ page }).include(".mastery-heat").withTags(rules).analyze()).violations.map((v) => v.id);
    expect(heat).toEqual([]);
  });
}

// 复习页（有到期题）与评估页（期末测验已交卷）也要零违规
for (const theme of ["night", "day"] as const) {
  test(`axe 零违规：复习进行中与期末测验结果（${theme}）`, async ({ page }) => {
    await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
    await page.goto("/");
    await page.evaluate(() => {
      const y = new Date(Date.now() - 86_400_000).toISOString();
      const att = {
        at: y,
        seed: 0,
        answer: { kind: "choice", choice: 3 },
        correct: false,
        confidence: "sure",
        hints: 0,
        scored: true,
        score: 0,
        tags: [],
      };
      const run = {
        at: y,
        seed: 3,
        points: 4,
        max: 56,
        results: [
          {
            id: "p0-lse-bug",
            seed: 5,
            answer: { kind: "bug", line: 2, fix: 0 },
            confidence: "sure",
            correct: false,
            credit: 0,
            points: 0,
            max: 3,
            tags: ["lse-overflow"],
          },
          {
            id: "p0-flops",
            seed: 6,
            answer: { kind: "estimate", value: "1e9" },
            confidence: "unsure",
            correct: true,
            credit: 1,
            points: 4,
            max: 4,
            tags: [],
          },
        ],
      };
      localStorage.setItem(
        "looplab:progress",
        JSON.stringify({
          version: 2,
          updatedAt: y,
          last: null,
          reading: {},
          mastery: {},
          items: { "d4-p1": { hints: 0, seed: 0, attempts: [att] } },
          review: { "d4-p1": { box: 1, due: y, flagged: true, tags: [] } },
          assessment: { scores: {}, rebuilt: {}, checklist: {} },
          labs: {},
          checkpoints: { final: { draft: null, runs: [run] } },
        }),
      );
    });
    const rules = ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"];
    const scan = async (sel: string) => {
      await settleAnimations(page);
      const r = await new AxeBuilder({ page }).include(sel).withTags(rules).exclude(".katex-html").analyze();
      return r.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
    };
    await open(page, "/review");
    await expect(page.locator(".step-pane .qcard")).toBeVisible();
    expect(await scan("main")).toEqual([]);
    await open(page, "/");
    await expect(page.locator(".review-cue")).toBeVisible();
    expect(await scan(".hero")).toEqual([]);
    await open(page, "/assessment");
    await page.locator(".cp-item-t").first().click();
    await expect(page.locator(".cp-review .qfeedback")).toBeVisible();
    expect(await scan("main")).toEqual([]);
  });
}
