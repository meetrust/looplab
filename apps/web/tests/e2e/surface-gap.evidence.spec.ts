import { expect, test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { engineSha256 } from "../../../../tools/surface-runtime.mjs";
import { focusLinkByKeyboard, open, settleAnimations } from "./helpers";
import { scanSurfaceGaps } from "./surface-gap";

/**
 * EVIDENCE=phase-02b EVIDENCE_DIR=/absolute/path pnpm --filter @looplab/web test:e2e surface-gap.evidence
 * 每个浏览器复跑原 108 项。1152px / 720px 的高 DPR 组合是等效视口。
 */
const LABEL = process.env.EVIDENCE ?? "run";
const DIR = process.env.EVIDENCE_DIR ?? join("test-results", "surface-gap-evidence");
test.use({ trace: "off" });

const TARGETS = [
  { id: "SG-01", route: "/references", heading: "ref-h", prev: "article.card", next: ".note.warn", memberGap: 24 },
  { id: "SG-02", route: "/assessment", heading: "as-defense-h", prev: "details.drill", next: ".note", memberGap: 12 },
  { id: "SG-03", route: "/", heading: "admin-h", prev: "figure.fig", next: "div.card", memberGap: null },
] as const;

type Target = (typeof TARGETS)[number];
type Theme = "day" | "night";
type State = { name: string; id: string; enter: (page: Page, touch: boolean) => Promise<string> };
const sectionRoot = (heading: string) => `section[aria-labelledby="${heading}"]`;

/** 报告第 6 节的独立 DOM 几何测量。 */
function measure({ heading, prev: prevSelector, next: nextSelector }: Target) {
  const section = document.querySelector(`section[aria-labelledby="${heading}"]`);
  if (!section) throw new Error("未找到目标章节");
  const members = [...section.querySelectorAll(prevSelector)];
  const first = members.at(0);
  const prev = members.at(-1);
  const next = section.querySelector(nextSelector);
  const head = section.querySelector(".sh, .sec-head");
  if (!first || !prev || !next || !head) throw new Error("未找到目标表面或标题");
  const rect = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width, height: r.height };
  };
  const describe = (el: Element) => {
    const cs = getComputedStyle(el);
    return {
      element: el.tagName,
      className: el.className,
      display: cs.display,
      rowGap: cs.rowGap,
      marginBlockStart: cs.marginBlockStart,
      marginBlockEnd: cs.marginBlockEnd,
      borderTopWidth: cs.borderTopWidth,
      borderBottomWidth: cs.borderBottomWidth,
      borderTopStyle: cs.borderTopStyle,
      borderTopColor: cs.borderTopColor,
      borderRadius: cs.borderRadius,
      backgroundColor: cs.backgroundColor,
      color: cs.color,
      maxWidth: cs.maxWidth,
      rect: rect(el),
    };
  };
  const boundary = (upper: Element, lower: Element) => {
    const a = rect(upper);
    const b = rect(lower);
    return { gapCssPx: b.top - a.bottom, horizontalOverlapCssPx: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) };
  };
  let owner = prev.parentElement!;
  while (!owner.contains(next)) owner = owner.parentElement!;
  const sectionStyle = getComputedStyle(section);
  const note = next.matches(".note") ? next : null;
  return {
    route: location.pathname,
    theme: document.documentElement.dataset.theme || "night",
    viewport: { width: innerWidth, height: innerHeight },
    dpr: devicePixelRatio,
    userAgent: navigator.userAgent,
    expectedGapCssPx: 24,
    token: sectionStyle.getPropertyValue("--sp-5").trim(),
    ...boundary(prev, next),
    sameParent: prev.parentElement === next.parentElement,
    section: describe(section),
    prev: describe(prev),
    next: describe(next),
    prevParent: describe(prev.parentElement!),
    nextParent: describe(next.parentElement!),
    layoutOwner: describe(owner),
    heading: rect(head),
    first: rect(first),
    headingGap: boundary(head, first),
    memberGaps: members.slice(1).map((member, index) => boundary(members[index]!, member)),
    note: note && {
      text: note.textContent,
      role: note.getAttribute("role"),
      icon: note.querySelector(".note-head .i")?.getAttribute("class"),
      iconAriaHidden: note.querySelector(".note-head .i")?.getAttribute("aria-hidden"),
    },
  };
}

const defense = 'section[aria-labelledby="as-defense-h"]';
const admin = 'section[aria-labelledby="admin-h"]';
const STATES: Record<Target["id"], State[]> = {
  "SG-01": [
    {
      name: "默认",
      id: "default",
      enter: async (page) => {
        const refs = page.locator('section[aria-labelledby="ref-h"]');
        const cards = refs.locator("article.card");
        await expect(cards.first()).toBeVisible();
        const count = await cards.count();
        expect(count).toBeGreaterThan(1);
        await expect(refs.locator(".note.warn")).toContainText("关于 GLM-5.4");
        return `${count} 张资料卡与 GLM-5.4 提醒已显示`;
      },
    },
  ],
  "SG-02": [
    {
      name: "折叠",
      id: "collapsed",
      enter: async (page) => {
        await expect(page.locator(`${defense} details.drill`)).toHaveCount(5);
        await expect(page.locator(`${defense} details.drill[open]`)).toHaveCount(0);
        return "5 道答辩题均折叠";
      },
    },
    {
      name: "展开",
      id: "expanded",
      enter: async (page, touch) => {
        const last = page.locator(`${defense} details.drill`).last();
        const summary = last.locator("summary");
        if (touch) await summary.tap();
        else await summary.click();
        await expect(last).toHaveAttribute("open", "");
        await expect(last.locator(".blk-list")).toBeVisible();
        return "最后一道答辩题的要点可见";
      },
    },
  ],
  "SG-03": [
    {
      name: "无记录",
      id: "empty",
      enter: async (page) => {
        await expect(page.locator(admin)).toContainText("诊断作答 0 题");
        expect(await page.evaluate(() => localStorage.getItem("looplab:progress"))).toBeNull();
        return "诊断作答 0 题，主记录键为空";
      },
    },
    {
      name: "有记录",
      id: "recorded",
      enter: async (page) => {
        const q = page.locator(".step-pane .qcard");
        await q.getByRole("radio", { name: "报错" }).click();
        await q.getByRole("radio", { name: "有把握" }).click();
        await q.getByRole("button", { name: "核对答案" }).click();
        await expect(q.getByRole("status")).toContainText("回答不对");
        await expect(page.locator(admin)).toContainText("诊断作答 1 题");
        expect(await page.evaluate(() => Boolean(localStorage.getItem("looplab:progress")))).toBe(true);
        return "诊断题已判错，记录卡显示诊断作答 1 题";
      },
    },
    {
      name: "损坏后恢复",
      id: "recovered",
      enter: async (page) => {
        await page.evaluate(() => localStorage.setItem("looplab:progress", "{broken"));
        await page.reload({ waitUntil: "networkidle" });
        await expect(page.getByText("旧记录无法读取，已重新开始")).toBeVisible();
        await expect(page.locator(admin)).toContainText("诊断作答 0 题");
        expect(await page.evaluate(() => localStorage.getItem("looplab:progress:backup"))).toBe("{broken");
        return "恢复提示可见，作答数已清零，备份键保留原始数据";
      },
    },
  ],
};

/** 截取表面交界处，范围与第一轮视觉证据一致。 */
async function shot(page: Page, t: Target, file: string) {
  const clip = await page.evaluate(({ heading, prev: p, next: n }) => {
    const section = document.querySelector(`section[aria-labelledby="${heading}"]`)!;
    const prev = [...section.querySelectorAll(p)].at(-1)!;
    const next = section.querySelector(n)!;
    next.scrollIntoView({ block: "center", behavior: "instant" });
    const a = prev.getBoundingClientRect();
    const b = next.getBoundingClientRect();
    const left = Math.max(0, Math.min(a.left, b.left) - 16);
    const right = Math.min(innerWidth, Math.max(a.right, b.right) + 16);
    const top = Math.max(0, a.bottom - 120);
    const bottom = Math.min(innerHeight, Math.max(b.top + 120, a.bottom + 160));
    return { x: left, y: top, width: right - left, height: bottom - top };
  }, t);
  await page.screenshot({ path: file, clip });
}

async function focusReference(page: Page, file: string) {
  const link = page
    .locator(`${sectionRoot("ref-h")} article.card`)
    .last()
    .locator("a")
    .last();
  const keys = await focusLinkByKeyboard(page, link);
  const evidence = await link.evaluate((el) => {
    const cs = getComputedStyle(el);
    const link = el.getBoundingClientRect();
    return {
      focused: document.activeElement === el,
      focusVisible: el.matches(":focus-visible"),
      label: el.textContent,
      outline: [cs.outlineStyle, cs.outlineWidth, cs.outlineOffset, cs.outlineColor],
      rect: link.toJSON(),
    };
  });
  expect(evidence.focusVisible).toBe(true);
  expect(evidence.outline.slice(0, 3)).toEqual(["solid", "2px", "3px"]);
  await shot(page, TARGETS[0], file);
  return { keys, ...evidence };
}

async function collect(
  page: Page,
  browser: Browser,
  t: Target,
  theme: Theme,
  project: string,
  widths: number[],
  touch: boolean,
  visual: boolean,
) {
  const rows = [];
  const root = sectionRoot(t.heading);
  for (const state of STATES[t.id]) {
    await open(page, t.route);
    const proof = await state.enter(page, touch);
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(() => document.fonts.ready);
      await settleAnimations(page);
      const m = await page.evaluate(measure, t);
      const stateId = `${t.id}/${state.id}`;
      const required = [`${root} ${t.prev}`, `${root} ${t.next}`];
      if (state.id === "recovered") required.push(`${root} .note.warn`);
      const raw = await scanSurfaceGaps(page, { root, stateId, required, proof, expectedTheme: theme });
      const boundaryPairIds = await page.evaluate(
        ({ required, pairs }) => {
          const upper = [...document.querySelectorAll(required[0]!)].at(-1);
          const lower = document.querySelector(required[1]!);
          return pairs
            .filter((pair) => document.querySelector(pair.aSelector) === upper && document.querySelector(pair.bSelector) === lower)
            .map((pair) => pair.pairId);
        },
        { required, pairs: raw.pairs.filter((pair) => pair.axis === "block" && Math.abs(pair.gap - m.gapCssPx) <= 1) },
      );
      const shotId = `${LABEL}-${browser.browserType().name()}-${t.id}-${state.id}-${theme}-${width}`;
      let screenshot: string | null = null;
      let focusScreenshot: string | null = null;
      let focus = null;
      if (visual && width === widths[0]) {
        screenshot = `${shotId}.png`;
        await shot(page, t, join(DIR, screenshot));
        if (t.id === "SG-01") {
          focusScreenshot = `${shotId}-focus.png`;
          focus = await focusReference(page, join(DIR, focusScreenshot));
        }
      }
      rows.push({
        id: t.id,
        label: LABEL,
        project,
        state: state.name,
        stateId,
        proof,
        browser: `${browser.browserType().name()} ${browser.version()}`,
        sourceSha: process.env.SURFACE_SOURCE_SHA ?? null,
        engineSha256,
        requestedViewport: { width, height: 900 },
        ...m,
        screenshot,
        focusScreenshot,
        focus,
        boundaryPairIds,
        raw,
      });
      const context = `${stateId} ${project} ${theme} ${width}px`;
      expect.soft(m.theme, context).toBe(theme);
      expect.soft(m.viewport.width, context).toBe(width);
      expect.soft(m.horizontalOverlapCssPx, context).toBeGreaterThan(0);
      expect.soft(Math.abs(m.gapCssPx - 24), context).toBeLessThanOrEqual(1);
      expect.soft(m.layoutOwner.rowGap, context).toBe("24px");
      expect.soft(m.token, context).toBe("24px");
      expect.soft(Math.abs(m.headingGap.gapCssPx - 32), context).toBeLessThanOrEqual(1);
      expect.soft(boundaryPairIds, context).toHaveLength(1);
      if (t.memberGap !== null) {
        for (const pair of m.memberGaps) expect.soft(Math.abs(pair.gapCssPx - t.memberGap), context).toBeLessThanOrEqual(1);
        expect.soft(m.note?.iconAriaHidden, context).toBe("true");
        expect.soft(m.note?.role, context).toBeNull();
        expect.soft(m.next.maxWidth, context).not.toBe("none");
        expect.soft(Math.abs(m.next.rect.left - m.prev.rect.left), context).toBeLessThanOrEqual(1);
      }
      expect.soft(raw.status, context).toBe("pass");
      expect.soft(raw.scopeStatus, context).toBe("pass");
      expect.soft(raw.scopes, context).toEqual([]);
    }
  }
  return rows;
}

for (const theme of ["night", "day"] as const) {
  for (const t of TARGETS) {
    test(`@evidence ${t.id}（${theme}）`, async ({ page, browser, isMobile, hasTouch }, info) => {
      test.setTimeout(180_000);
      mkdirSync(DIR, { recursive: true });
      await page.addInitScript((v) => localStorage.setItem("looplab:theme", v), theme);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const project = info.project.name;
      const widths = isMobile ? [390] : [1440, 1024, 760, 390, 360, 320];
      const rows = await collect(page, browser, t, theme, project, widths, hasTouch, true);
      if (!isMobile) {
        for (const [width, dpr, zoom] of [
          [1152, 1.25, "125%"],
          [720, 2, "200%"],
        ] as const) {
          const context = await browser.newContext({
            baseURL: info.project.use.baseURL,
            viewport: { width, height: 900 },
            deviceScaleFactor: dpr,
            reducedMotion: "reduce",
          });
          await context.addInitScript((v) => localStorage.setItem("looplab:theme", v), theme);
          const zoomPage = await context.newPage();
          rows.push(...(await collect(zoomPage, browser, t, theme, `desktop-zoom-${zoom}`, [width], false, false)));
          await context.close();
        }
      }
      writeFileSync(join(DIR, `${LABEL}-${t.id}-${theme}-${project}.json`), JSON.stringify(rows, null, 1) + "\n");
    });
  }
}
