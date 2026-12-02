import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import { focusLinkByKeyboard, open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

/**
 * 相邻独立表面的间距（docs/ui-layout-fix.md）。
 * 1. Token 守卫：间距 Token 与焦点环仍是规范值，改 Token 掩盖不了问题。
 * 2. SG-01 / SG-02 / SG-03：报告里三处边界的定点几何断言，双主题、各状态。
 */

const SURFACE_GAP = 24; // sp-5：卡片与图表之间
const COMPACT_GAP = 12; // sp-3：答辩题这类紧凑重复项
const HEAD_GAP = 32; // sp-6：章节标题（.sh）的下外边距
const EPSILON = 1;

type Theme = "night" | "day";

async function useTheme(page: Page, theme: Theme) {
  await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
}

async function ready(page: Page, theme: Theme) {
  await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(theme === "day" ? "day" : null);
  await page.evaluate(() => document.fonts.ready);
}

async function gapBetween(prev: Locator, next: Locator) {
  const [a, b] = await Promise.all([prev.boundingBox(), next.boundingBox()]);
  if (!a || !b) throw new Error("表面不可测量");
  return {
    gap: Math.round((b.y - (a.y + a.height)) * 100) / 100,
    overlapX: Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  };
}

/** 净间距落在 expected ± 1px，且两块在同一栏（横向投影重叠）。同时卡住上限，防止意外的双重间距。 */
async function assertGap(prev: Locator, next: Locator, expected: number, what: string) {
  await expect(prev).toBeVisible();
  await expect(next).toBeVisible();
  await expect
    .poll(
      async () => {
        const { gap, overlapX } = await gapBetween(prev, next);
        return overlapX > 0 ? gap : Number.NaN;
      },
      { message: `${what}：应有 ${expected}px 净间距（横向投影须重叠）` },
    )
    .toBeGreaterThanOrEqual(expected - EPSILON);
  const { gap } = await gapBetween(prev, next);
  expect(gap, `${what}：不应超过 ${expected}px`).toBeLessThanOrEqual(expected + EPSILON);
}

/** 章节标题到第一块表面的距离保持 sp-6：把内容放进新的布局容器后，不能出现双重间距。 */
async function assertHeadGap(section: Locator, first: Locator) {
  await assertGap(section.locator(".sh, .sec-head").first(), first, HEAD_GAP, "章节标题 → 第一块表面");
}

async function scanBoundary(page: Page, info: TestInfo, heading: string, stateId: string, proof: string, members: string[]) {
  const root = `section[aria-labelledby="${heading}"]`;
  await assertSurfaceGaps(page, { root, stateId, proof, required: members.map((member) => `${root} ${member}`) }, info);
}

test("Token 守卫：间距 Token 与焦点环仍是规范值", async ({ page, isMobile }) => {
  test.skip(isMobile, "Token 与视口无关");
  await open(page, "/references");
  const tokens = await page.evaluate(() => {
    const cs = getComputedStyle(document.documentElement);
    return ["--sp-2", "--sp-3", "--sp-5", "--sp-6", "--sp-8"].map((t) => cs.getPropertyValue(t).trim());
  });
  expect(tokens).toEqual(["8px", "12px", "24px", "32px", "64px"]);
  // 检测器把焦点环外伸算作 5px（2px 环 + 3px 偏移）；这里确认页面实际的焦点环没有变
  const link = page.locator("main a[href^='http']").first();
  await focusLinkByKeyboard(page, link);
  const ring = await link.evaluate((el) => {
    const cs = getComputedStyle(el);
    return [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset];
  });
  expect(ring).toEqual(["solid", "2px", "3px"]);
});

for (const theme of ["night", "day"] as const) {
  test.describe(`surface-gap 定点（${theme}）`, () => {
    test.beforeEach(async ({ page }) => {
      await useTheme(page, theme);
      await page.emulateMedia({ reducedMotion: "reduce" });
    });

    test("SG-01 参考资料：最后一张资料卡 → 关于 GLM-5.4 提醒为 sp-5", async ({ page }, info) => {
      await open(page, "/references");
      await ready(page, theme);
      const s = page.locator('section[aria-labelledby="ref-h"]');
      const cards = s.locator("article.card");
      const note = s.locator(".note.warn").filter({ hasText: "关于 GLM-5.4" });
      const n = await cards.count();
      expect(n).toBeGreaterThan(1);
      await assertHeadGap(s, cards.first());
      for (let i = 1; i < n; i++) await assertGap(cards.nth(i - 1), cards.nth(i), SURFACE_GAP, `资料卡 ${i} → ${i + 1}`);
      await assertGap(cards.last(), note, SURFACE_GAP, "最后一张资料卡 → GLM 提醒");
      // 提醒保持原有宽度约束与左对齐：不超过 75ch，左边与资料卡对齐
      const [card, box] = [await cards.last().boundingBox(), await note.boundingBox()];
      expect(Math.abs(box!.x - card!.x)).toBeLessThanOrEqual(EPSILON);
      const maxWidth = await note.evaluate((el) => getComputedStyle(el).maxWidth);
      expect(maxWidth).not.toBe("none");
      expect(box!.width).toBeLessThanOrEqual(card!.width + EPSILON);
      await expect(note.locator(".note-head .i")).toHaveAttribute("aria-hidden", "true");
      await expect(note).toContainText("官方博客页面可以访问，但正文由脚本渲染");
      await expect(note).toContainText("GLM-5.4 的真实设计");
      // 键盘：最后一张卡的外链聚焦时，焦点环（外伸 5px）不压到提醒
      const link = cards.last().locator("a").last();
      await focusLinkByKeyboard(page, link);
      const ring = await link.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const cs = getComputedStyle(el);
        return { style: cs.outlineStyle, reach: r.bottom + parseFloat(cs.outlineWidth) + parseFloat(cs.outlineOffset) };
      });
      expect(ring.style, "键盘聚焦时应显示焦点环").toBe("solid");
      expect(ring.reach).toBeLessThan((await note.boundingBox())!.y);
      await scanBoundary(page, info, "ref-h", "SG-01/default", `${n} 个可见的资料卡与 GLM-5.4 提醒`, ["article.card", ".note.warn"]);
    });

    test("SG-02 结业答辩：题组内 sp-3；最后一题 → 关于 AI Review 提醒为 sp-5，折叠与展开都一样", async ({ page, isMobile }, info) => {
      await open(page, "/assessment");
      await ready(page, theme);
      const s = page.locator('section[aria-labelledby="as-defense-h"]');
      const items = s.locator("details.drill");
      const note = s.locator(".note").filter({ hasText: "关于 AI Review" });
      const n = await items.count();
      expect(n).toBeGreaterThan(1);
      await assertHeadGap(s, items.first());
      for (let i = 1; i < n; i++) await assertGap(items.nth(i - 1), items.nth(i), COMPACT_GAP, `答辩题 ${i} → ${i + 1}`);
      const last = items.last();
      await expect(note.locator(".note-head .i")).toHaveAttribute("aria-hidden", "true");
      await expect(note).toContainText("本课程的学习与评估不依赖任何聊天 API");
      await expect(s.locator("details.drill[open]")).toHaveCount(0);
      await assertGap(last, note, SURFACE_GAP, "最后一题（折叠）→ 提醒");
      await scanBoundary(page, info, "as-defense-h", "SG-02/collapsed", `${n} 个题目均折叠`, ["details.drill", ".note"]);
      // 手机项目用触摸轻点展开，桌面用鼠标
      if (isMobile) await last.locator("summary").tap();
      else await last.locator("summary").click();
      await expect(last).toHaveAttribute("open", "");
      await assertGap(last, note, SURFACE_GAP, "最后一题（展开）→ 提醒");
      // 展开后题组内部间距不变
      await assertGap(items.nth(n - 2), last, COMPACT_GAP, "展开后答辩题间距");
      await expect(last.locator(".blk-list")).toBeVisible();
      await scanBoundary(page, info, "as-defense-h", "SG-02/expanded", "最后一题的要点已展开", ["details.drill", ".note"]);
    });

    test("SG-03 学习记录：FIG.02 热力格 → 记录管理卡片为 sp-5（无记录 / 有记录 / 损坏后恢复）", async ({ page }, info) => {
      const check = async (state: string) => {
        await ready(page, theme);
        const s = page.locator('section[aria-labelledby="admin-h"]');
        const fig = s.locator("figure.fig");
        const card = s.locator("div.card").filter({ has: page.getByRole("button", { name: "清除全部学习记录" }) });
        await expect(fig).toHaveCount(1);
        await expect(fig.locator("tbody tr")).toHaveCount(8);
        await assertHeadGap(s, fig);
        await assertGap(fig, card, SURFACE_GAP, `热力格 → 管理卡片（${state}）`);
        return { s, card };
      };
      // 无记录
      await open(page, "/");
      const empty = await check("无记录");
      await expect(empty.card).toContainText("诊断作答 0 题");
      await scanBoundary(page, info, "admin-h", "SG-03/empty", "诊断作答 0 题", ["figure.fig", "div.card"]);
      // 有记录：诊断第一题答错（同时产生误区标记）
      const q = page.locator(".step-pane .qcard");
      await q.getByRole("radio", { name: "报错" }).click();
      await q.getByRole("radio", { name: "有把握" }).click();
      await q.getByRole("button", { name: "核对答案" }).click();
      await expect(q.getByRole("status")).toContainText("回答不对");
      const { s } = await check("有记录");
      await expect(s.getByText("诊断作答 1 题")).toBeVisible();
      await scanBoundary(page, info, "admin-h", "SG-03/recorded", "诊断作答 1 题", ["figure.fig", "div.card"]);
      // 损坏后恢复：卡片里出现提醒，外部间距不变
      await page.evaluate(() => localStorage.setItem("looplab:progress", "{broken"));
      await page.reload({ waitUntil: "networkidle" });
      const { card } = await check("损坏后恢复");
      await expect(card.getByText("旧记录无法读取，已重新开始")).toBeVisible();
      expect(await page.evaluate(() => localStorage.getItem("looplab:progress:backup"))).toBe("{broken");
      await scanBoundary(page, info, "admin-h", "SG-03/recovered", "旧记录恢复提示已出现，原始数据存在备份键", [
        "figure.fig",
        "div.card",
        ".note.warn",
      ]);
    });
  });
}
