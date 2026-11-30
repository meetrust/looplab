import { test, type Browser, type Page } from "@playwright/test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { open } from "./helpers";

/**
 * 研发记录用的证据采集（@evidence，默认不跑）：
 *   EVIDENCE=before|after pnpm test:e2e surface-gap.evidence
 * 对 SG-01 / SG-02 / SG-03 按报告第 6 节的测量脚本记录 G、横向投影、computed styles、主题、视口、DPR、浏览器版本，
 * 在桌面 1440 与手机 390 下截取边界附近的区域。另用 1152 / 720 宽、DPR 1.25 / 2 的视口模拟 1440 窗口放大到
 * 125% / 200% 后的 CSS 布局——这是等效视口，不是真实的浏览器缩放。
 */

const LABEL = process.env.EVIDENCE ?? "run";
const DIR = process.env.EVIDENCE_DIR ?? join("test-results", "surface-gap-evidence");

type Target = { id: string; route: string; heading: string; prev: string; next: string };
const TARGETS: Target[] = [
  { id: "SG-01", route: "/references", heading: "ref-h", prev: "article.card", next: ".note.warn" },
  { id: "SG-02", route: "/assessment", heading: "as-defense-h", prev: "details.drill", next: ".note" },
  { id: "SG-03", route: "/", heading: "admin-h", prev: "figure.fig", next: "div.card" },
];

/** 报告第 6 节的控制台脚本，参数化后在页面里执行。 */
function measure([heading, prevSelector, nextSelector]: [string, string, string]) {
  const section = document.querySelector(`section[aria-labelledby="${heading}"]`);
  if (!section) throw new Error("未找到目标章节");
  const prev = [...section.querySelectorAll(prevSelector)].at(-1);
  const next = section.querySelector(nextSelector);
  if (!prev || !next) throw new Error("未找到目标表面");
  const describe = (el: Element) => {
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return {
      element: el.tagName,
      className: el.className,
      display: cs.display,
      rowGap: cs.rowGap,
      marginBlockStart: cs.marginBlockStart,
      marginBlockEnd: cs.marginBlockEnd,
      borderTopWidth: cs.borderTopWidth,
      borderBottomWidth: cs.borderBottomWidth,
      maxWidth: cs.maxWidth,
      rect: { top: r.top, bottom: r.bottom, left: r.left, right: r.right },
    };
  };
  const a = prev.getBoundingClientRect();
  const b = next.getBoundingClientRect();
  return {
    route: location.pathname,
    theme: document.documentElement.dataset.theme || "night",
    viewport: { width: innerWidth, height: innerHeight },
    dpr: devicePixelRatio,
    userAgent: navigator.userAgent,
    expectedGapCssPx: 24,
    token: getComputedStyle(section).getPropertyValue("--sp-5").trim(),
    gapCssPx: Math.round((b.top - a.bottom) * 100) / 100,
    horizontalOverlapCssPx: Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)),
    sameParent: prev.parentElement === next.parentElement,
    section: describe(section),
    prev: describe(prev),
    next: describe(next),
    prevParent: describe(prev.parentElement!),
    nextParent: describe(next.parentElement!),
  };
}

/** 进入各目标的待测状态。 */
const STATES: Record<string, { name: string; enter: (page: Page) => Promise<void> }[]> = {
  "SG-01": [{ name: "默认", enter: async () => {} }],
  "SG-02": [
    { name: "折叠", enter: async () => {} },
    {
      name: "展开",
      enter: async (page) => {
        await page.locator('section[aria-labelledby="as-defense-h"] details.drill').last().locator("summary").click();
      },
    },
  ],
  "SG-03": [
    { name: "无记录", enter: async () => {} },
    {
      name: "有记录",
      enter: async (page) => {
        const q = page.locator(".step-pane .qcard");
        await q.getByRole("radio", { name: "报错" }).click();
        await q.getByRole("radio", { name: "有把握" }).click();
        await q.getByRole("button", { name: "核对答案" }).click();
        await q.getByRole("status").waitFor();
      },
    },
    {
      name: "损坏后恢复",
      enter: async (page) => {
        await page.evaluate(() => localStorage.setItem("looplab:progress", "{broken"));
        await page.reload({ waitUntil: "networkidle" });
        await page.getByText("旧记录无法读取，已重新开始").waitFor();
      },
    },
  ],
};

async function settle(page: Page) {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== "running"),
  );
}

/** 截取两块表面交界处：上块底边上方 120px 到下块顶边下方 120px，横向取内容栏。 */
async function shot(page: Page, t: Target, file: string) {
  const clip = await page.evaluate(
    ([heading, p, n]) => {
      const section = document.querySelector(`section[aria-labelledby="${heading}"]`)!;
      const prev = [...section.querySelectorAll(p)].at(-1)!;
      const next = section.querySelector(n)!;
      next.scrollIntoView({ block: "center" });
      const a = prev.getBoundingClientRect();
      const b = next.getBoundingClientRect();
      const left = Math.max(0, Math.min(a.left, b.left) - 16);
      const right = Math.min(innerWidth, Math.max(a.right, b.right) + 16);
      const top = Math.max(0, a.bottom - 120);
      const bottom = Math.min(innerHeight, Math.max(b.top + 120, a.bottom + 160));
      return { x: left, y: top, width: right - left, height: bottom - top };
    },
    [t.heading, t.prev, t.next] as const,
  );
  await page.screenshot({ path: file, clip });
}

async function collect(page: Page, browser: Browser, t: Target, theme: string, project: string, widths: number[], shots: number[]) {
  const rows: unknown[] = [];
  for (const state of STATES[t.id]!) {
    await open(page, t.route);
    await state.enter(page);
    for (const w of widths) {
      await page.setViewportSize({ width: w, height: 900 });
      await settle(page);
      const m = await page.evaluate(measure, [t.heading, t.prev, t.next] as [string, string, string]);
      rows.push({ id: t.id, label: LABEL, project, state: state.name, browser: `chromium ${browser.version()}`, ...m });
      if (shots.includes(w) && state === STATES[t.id]![0]) {
        await shot(page, t, join(DIR, `${LABEL}-${t.id}-${theme}-${w}.png`));
      }
    }
  }
  return rows;
}

for (const theme of ["night", "day"] as const) {
  for (const t of TARGETS) {
    test(`@evidence ${t.id}（${theme}）`, async ({ page, browser }, info) => {
      mkdirSync(DIR, { recursive: true });
      await page.addInitScript((v) => localStorage.setItem("looplab:theme", v), theme);
      await page.emulateMedia({ reducedMotion: "reduce" });
      const project = info.project.name;
      const rows =
        project === "desktop"
          ? await collect(page, browser, t, theme, project, [1440, 1024, 760, 390, 360, 320], [1440])
          : await collect(page, browser, t, theme, project, [390], [390]);
      if (project === "desktop") {
        // 等效缩放：1440 宽的窗口放大到 125% / 200%
        for (const [width, dpr, zoom] of [
          [1152, 1.25, "125%"],
          [720, 2, "200%"],
        ] as const) {
          const ctx = await browser.newContext({
            baseURL: info.project.use.baseURL,
            viewport: { width, height: 900 },
            deviceScaleFactor: dpr,
            reducedMotion: "reduce",
          });
          await ctx.addInitScript((v) => localStorage.setItem("looplab:theme", v), theme);
          const p = await ctx.newPage();
          const zr = await collect(p, browser, t, theme, `desktop-zoom-${zoom}`, [width], []);
          rows.push(...zr);
          await ctx.close();
        }
      }
      writeFileSync(join(DIR, `${LABEL}-${t.id}-${theme}-${project}.json`), JSON.stringify(rows, null, 1));
    });
  }
}
