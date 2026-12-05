import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expectNoHorizontalScroll, open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

const catalog: { primaryShard: string; shards: { id: string; file: string; sha256: string }[] } = JSON.parse(
  readFileSync(resolve(import.meta.dirname, "../../src/content/data/phase-03c-index.json"), "utf8"),
);
const legacy = readFileSync(resolve(import.meta.dirname, "../../src/content/data/ablation-vartrack-params.json"), "utf8");
const fixtureDir = process.env.LOOPLAB_STUDY_FIXTURES ?? resolve(import.meta.dirname, "../../public/research/phase-03c");
const fixture = "vartrack-flops-main-1.json";
const quick = expect.configure({ timeout: 3500 });

test("研究工作台列出唯一预注册主要对照及实际分子分母", async ({ page }) => {
  await open(page, "/workbench");
  await quick(page.getByRole("button", { name: "查看正式研究" })).toBeVisible();
  await page.getByRole("button", { name: "查看正式研究" }).click();
  const result = page.getByRole("region", { name: "主要预注册对照", exact: true });
  await expect(result).toContainText("预注册正向假设未获支持");
  await expect(result).toContainText("−1.354166667");
  await expect(result).toContainText("7.521489757");
  await expect(result).toContainText("3.363712478");
  await expect(result).toContainText("5 / 5");
  await expect(result).toContainText("106/128");
  await expect(result).toContainText("77/128");
  await result.scrollIntoViewIfNeeded();
  await test.info().attach("primary-comparison", { body: await result.screenshot(), contentType: "image/png" });
});

test("预算表 940×725：Run、状态和配置完整，容器可滚至末列", async ({ page, browserName, isMobile }) => {
  await page.setViewportSize({ width: 940, height: 725 });
  await page.addInitScript(() => localStorage.setItem("looplab:theme", "day"));
  await open(page, "/workbench");
  await page.getByLabel("正式研究分片", { exact: true }).selectOption("vartrack-params-main-1");
  await page.getByRole("button", { name: "查看正式研究" }).click();
  await expect(page.getByRole("link", { name: "下载原始 V2 JSON" })).toHaveAttribute("href", /\/vartrack-params-main-1\.json$/);
  const table = page.getByRole("table", { name: "模型配置与实际预算", exact: true });
  await expect(table.locator("tbody tr")).toHaveCount(20);
  await page.evaluate(() => document.fonts.ready);
  await expectNoHorizontalScroll(page);
  const scroller = page.getByRole("region", { name: "模型配置与实际预算", exact: true });
  await scroller.evaluate((node) => window.scrollTo({ top: window.scrollY + node.getBoundingClientRect().top - 96, behavior: "instant" }));

  const rows = await table.locator("tbody tr").evaluateAll((nodes) => {
    function textBoxes(cell: HTMLTableCellElement) {
      const range = document.createRange();
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
      const boxes: DOMRect[] = [];
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        if (!text.textContent?.trim()) continue;
        range.selectNodeContents(text);
        boxes.push(...range.getClientRects());
      }
      return boxes;
    }

    function inlineOverflow(cell: HTMLTableCellElement, boxes: DOMRect[]) {
      const bounds = cell.getBoundingClientRect();
      return Math.max(0, ...boxes.map((box) => Math.max(bounds.left - box.left, box.right - bounds.right)));
    }

    return nodes.map((node) => {
      const { cells } = node as HTMLTableRowElement;
      const run = cells[0]!;
      const status = cells[1]!;
      const configuration = cells[2]!;
      const statusCell = status.getBoundingClientRect();
      const runBoxes = textBoxes(run);
      const statusBoxes = textBoxes(status);
      const configurationBoxes = textBoxes(configuration);
      const tokens = [];
      const walker = document.createTreeWalker(configuration, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        for (const match of text.textContent!.matchAll(/\b[dfN]=\d+/g)) {
          range.setStart(text, match.index);
          range.setEnd(text, match.index + match[0].length);
          tokens.push({ value: match[0], fragments: range.getClientRects().length });
        }
      }
      return {
        id: run.textContent,
        overflow: inlineOverflow(run, runBoxes),
        crossesStatusCell: runBoxes.some((box) => box.right > statusCell.left + 0.25),
        overlapsStatusText: runBoxes.some((box) =>
          statusBoxes.some(
            (statusBox) =>
              Math.min(box.right, statusBox.right) - Math.max(box.left, statusBox.left) > 0.25 &&
              Math.min(box.bottom, statusBox.bottom) - Math.max(box.top, statusBox.top) > 0.25,
          ),
        ),
        status: status.textContent,
        statusLines: new Set(statusBoxes.map((box) => box.top)).size,
        statusOverflow: inlineOverflow(status, statusBoxes),
        configurationOverflow: inlineOverflow(configuration, configurationBoxes),
        tokens,
      };
    });
  });
  await test.info().attach("research-budget-row-geometry", { body: JSON.stringify(rows), contentType: "application/json" });
  expect.soft(rows.filter((row) => row.overflow > 0.25 || row.crossesStatusCell || row.overlapsStatusText)).toEqual([]);
  expect.soft(rows.filter((row) => row.status !== "已完成" || row.statusLines !== 1 || row.statusOverflow > 0.25)).toEqual([]);
  expect
    .soft(
      rows.filter(
        (row) => row.configurationOverflow > 0.25 || row.tokens.length !== 3 || row.tokens.some((token) => token.fragments !== 1),
      ),
    )
    .toEqual([]);

  const measureScroll = () =>
    scroller.evaluate((node) => {
      const edge = node.getBoundingClientRect().right;
      const last = node.querySelector("tbody tr td:last-child")!;
      const range = document.createRange();
      range.selectNodeContents(last);
      return {
        offset: node.scrollLeft,
        max: node.scrollWidth - node.clientWidth,
        viewportOffset: window.scrollX,
        lastColumnTextClipped: range.getBoundingClientRect().right - edge,
      };
    });

  const start = await measureScroll();
  expect(start.max).toBeGreaterThan(0);
  expect(start.lastColumnTextClipped).toBeGreaterThan(0);
  await scroller.focus();
  await expect(scroller).toBeFocused();
  const beforeInput = await measureScroll();
  expect(beforeInput.offset).toBe(start.offset);
  const mobileWebKit = browserName === "webkit" && isMobile;
  const input = browserName === "webkit" && !isMobile ? "wheel" : "ArrowRight";
  const keyPresses = input === "wheel" ? 0 : mobileWebKit ? 16 : 1;
  const keyHoldMs = mobileWebKit ? 500 : 0;
  if (input === "wheel") {
    await scroller.hover({ position: { x: 600, y: 80 } });
    await page.mouse.wheel(256, 0);
  } else {
    // 移动 WebKit 模拟项目使用一串分开的方向键遍历整张表，以验证键盘输入。
    for (let index = 0; index < keyPresses; index += 1) {
      await page.keyboard.press(input, { delay: keyHoldMs });
    }
  }
  await expect.poll(async () => (await measureScroll()).offset).toBeGreaterThan(start.offset);
  const afterInput = await measureScroll();
  expect(afterInput.viewportOffset).toBe(0);
  if (mobileWebKit) {
    await expect.poll(async () => (await measureScroll()).offset).toBe(start.max);
  } else {
    await scroller.evaluate((node) => node.scrollTo({ left: node.scrollWidth, behavior: "instant" }));
  }
  const end = await measureScroll();
  await test.info().attach("research-budget-scroll-geometry", {
    body: JSON.stringify({
      browserName,
      isMobile,
      input,
      keyPresses,
      keyHoldMs,
      start,
      beforeInput,
      afterInput,
      end,
      endMethod: mobileWebKit ? "keyboard" : "element.scrollTo",
    }),
    contentType: "application/json",
  });
  expect(end.offset).toBe(end.max);
  expect(end.lastColumnTextClipped).toBeLessThanOrEqual(1);
  expect(end.viewportOffset).toBe(0);
  await expectNoHorizontalScroll(page);
});

for (const theme of ["night", "day"] as const) {
  test(`独立实验室真实 V2 导入 · ${theme} · 外部未验证且全页无 axe 违规`, async ({ page }) => {
    await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
    await open(page, "/lab/ablation");
    await page.getByLabel("导入 Python 导出的 JSON 文件").setInputFiles(resolve(fixtureDir, fixture));
    await quick(page.getByText("外部未验证 · V2", { exact: true })).toBeVisible();
    await expect(page.getByRole("alert")).toHaveCount(0);
    await expect(page.getByText("正式研究 · 03-C", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("columnheader", { name: "处理位置", exact: true })).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
      .exclude(".katex-html")
      .analyze();
    await test.info().attach(`research-v2-external-axe-${theme}`, { body: JSON.stringify(axe), contentType: "application/json" });
    expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((node) => node.target) }))).toEqual([]);
    await expect(page.getByRole("heading", { name: "分层 Seed 配对", level: 2 })).toBeVisible();
    await assertSurfaceGaps(page, { stateId: "research-v2-external", required: [".research-table"] }, test.info());
  });
}

test("Day 7 中的 V2 研究结果嵌在课程章节下", async ({ page }) => {
  await open(page, "/learn/day7");
  await page.getByLabel("导入 Python 导出的 JSON 文件").setInputFiles(resolve(fixtureDir, fixture));
  await expect(page.getByRole("heading", { name: "分层 Seed 配对", level: 3 })).toBeVisible();
});

test("V1 单 seed 的样本 SD 未定义，外部来源不借用历史档案的认证", async ({ page }) => {
  await open(page, "/lab/ablation");
  const parsed = JSON.parse(legacy);
  const text = JSON.stringify({ ...parsed, runs: parsed.runs.slice(0, 1) });
  await page.getByLabel("或粘贴 JSON 文本").fill(text);
  await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
  await expect(page.getByRole("alert")).toHaveCount(0);
  await quick(page.getByText("外部未验证 · V1 legacy", { exact: true })).toBeVisible();
  await expect(page.getByText(/每组实际处理 460,800 个位置/)).toHaveCount(0);
  await expect(page.getByText(/± 0\.0/)).toHaveCount(0);
  await expect(page.locator("caption", { hasText: /V1 teacher-forced exact match/ })).toBeVisible();
});

test("重复 JSON 键报错并保留此前成功导入的 V1", async ({ page }) => {
  await open(page, "/lab/ablation");
  await page.getByRole("button", { name: /载入仓库内置/ }).click();
  const table = page.getByRole("table", { name: "运行汇总表", exact: true });
  await expect(table.getByRole("row")).toHaveCount(9);
  const invalid = '{"schemaVersion":1,"schemaVersion":1,"runs":[]}';
  await page.getByLabel("或粘贴 JSON 文本").fill(invalid);
  await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
  await quick(page.getByRole("alert")).toContainText(/duplicate JSON key|重复 JSON 键/);
  await expect(table.getByRole("row")).toHaveCount(9);
  await assertSurfaceGaps(page, { stateId: "research-invalid-preserves-legacy", required: ['.err[role="alert"]'] }, test.info());
});

test("页眉品牌可访问名称包含可见标签，且通过 label-in-name", async ({ page }) => {
  await open(page, "/workbench");
  const result = await new AxeBuilder({ page }).include(".brand").withRules(["label-content-name-mismatch"]).analyze();
  await test.info().attach("brand-axe", { body: JSON.stringify(result), contentType: "application/json" });
  expect(result.violations.map(({ id }) => id)).toEqual([]);
  await quick(page.locator("a.brand")).toHaveAccessibleName(/LOOPLAB.*交互式 LLM 工程实验室/i);
});

for (const theme of ["night", "day"] as const) {
  for (const shard of catalog.shards) {
    test(`正式研究 ${shard.id} · ${theme} · 按需读取并保留实际状态`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
      const requested = new Set<string>();
      page.on("request", (req) => {
        const name = new URL(req.url()).pathname.split("/").at(-1) ?? "";
        if (catalog.shards.some((entry) => entry.file === name)) requested.add(name);
      });
      const errors = await open(page, "/workbench");
      expect([...requested]).toEqual([]);
      const view = page.getByLabel("正式研究分片");
      await view.selectOption(shard.id);
      await page.getByRole("button", { name: "查看正式研究" }).click();
      await expect(page.getByText("正式研究 · 03-C", { exact: true })).toBeVisible();
      expect([...requested]).toEqual([shard.file]);
      await expect(page.locator("a", { hasText: "下载原始 V2 JSON" })).toHaveAttribute("href", new RegExp(shard.file + "$"));
      await expect(page.locator("code", { hasText: shard.sha256 })).toHaveCount(1);
      const table = page.getByRole("table", { name: "模型配置与实际预算", exact: true });
      const data = JSON.parse(readFileSync(resolve(fixtureDir, shard.file), "utf8"));
      await expect(table.getByRole("row")).toHaveCount(data.runs.length + 1);
      if (shard.id === "parens-data-main-1") {
        await expect(page.getByText("部分结果", { exact: true })).toBeVisible();
        const selector = page.getByLabel("查看 Run");
        await selector.selectOption("parens-data-A_dense-s2");
        await expect(page.getByText("失败 · 计划终点缺失")).toBeVisible();
        await expect(page.getByText("Test 生成评估未测。")).toBeVisible();
        const comparisons = page.getByLabel("对照与分层");
        await comparisons.selectOption({ label: "D_loop_moe − A_dense · level-14-easy" });
        await expect(page.getByRole("table", { name: "分层 Seed 配对明细", exact: true })).toContainText("step-300 endpoint missing");
        await expect(page.getByText("2 / 3", { exact: true })).toBeVisible();
        await expect(page.getByText("768/1024", { exact: true })).toBeVisible();
      }
      if (shard.id === "vartrack-data-controls-1") {
        const comparisons = page.getByLabel("对照与分层");
        await comparisons.selectOption({ label: "D_fixed − depth_matched_moe · OOD-equal-hop" });
        await expect(page.getByText("3 / 3", { exact: true })).toBeVisible();
      }
      if (shard.id === "add-data-main-1") {
        await page.getByLabel("对照与分层").selectOption({ label: "D_loop_moe − A_dense · multicharacter" });
        await expect(page.getByText("3 / 3", { exact: true })).toBeVisible();
      }
      if (shard.id === catalog.primaryShard) {
        const result = page.getByRole("region", { name: "主要预注册对照", exact: true });
        await expect(result).toContainText("预注册正向假设未获支持");
        await expect(result).toContainText("−1.354166667");
        await expect(page.getByText("896/896", { exact: true }).first()).toBeVisible();
        await expect(page.getByRole("heading", { name: "主要预注册对照", level: 3 })).toBeVisible();
        const axe = await new AxeBuilder({ page })
          .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
          .exclude(".katex-html")
          .analyze();
        await test.info().attach(`research-axe-${theme}`, { body: JSON.stringify(axe), contentType: "application/json" });
        expect(axe.violations.map((v) => ({ id: v.id, nodes: v.nodes.map((node) => node.target) }))).toEqual([]);
        await result.scrollIntoViewIfNeeded();
        await test.info().attach(`research-primary-${theme}`, { body: await result.screenshot(), contentType: "image/png" });
      }
      await expectNoHorizontalScroll(page);
      await assertSurfaceGaps(page, { stateId: `research-${shard.id}-${theme}`, required: [".research-table"] }, test.info());
      expect(errors).toEqual([]);
    });
  }
}
