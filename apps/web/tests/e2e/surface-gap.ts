import { expect, type Page } from "@playwright/test";

/**
 * surface-gap：同一栏里纵向相邻的两块独立表面之间的净间距（Tight Surface 原则 2「紧凑」、原则 5 焦点环）。
 *
 * 独立表面 = 上下两条边框都看得见、至少 120×32 的盒子（卡片、图、提醒、折叠题、代码块……），按计算样式识别，
 * 不靠类名白名单，新组件不登记也会被检查。不算表面的：控件与控件组（按钮、输入、summary、label、
 * tablist / toolbar / radiogroup 等及其内部）；
 * min-height 等于某个固定高度 Token（--h-tag / --h-pill / --h-btn……）的芯片、规格条和按钮，换行变高也不算；
 * 不可见的元素（含折叠着的 <details> 里的内容）；表格内部；绝对 / 固定定位的浮层及其内部；
 * 带 [data-surface-attached] 的有意贴合组。
 *
 * 配对：按“外层表面”（最近的表面祖先，没有就是 <main>）分组，同组里给每块找正上方、横向重叠超过较窄者一半的
 * 最近一块。中间的无边框包装层（.stack、列表项……）不影响配对——只比较同一个 DOM 父节点会漏掉这类缺陷。
 *
 * 同一套规则也在 Tight Surface v2.7.0 的 tools/page_check.py（surface-gap）里，改一边要同步另一边。
 *
 * 判定（G = 下块顶 − 上块底，CSS px，误差 1px）：
 * - G < −1 重叠，|G| ≤ 1 边框相接：任何层级都不允许。
 * - 同一列表的重复项（类型相同，且在共同父节点下的那一层包装也相同，如 li > a.card）：G ≥ 6，
 *   即大于焦点环外伸的 5px（2px 环 + 3px 偏移）；原则 2 允许组件内部用刻度外的细间距。
 * - 表面内部、类型不同：G ≥ sp-2（组件内部用 sp-2–sp-4）。
 * - 页面一级（外层是 <main>）、类型不同或分属不同的组：G ≥ sp-5（卡片与图表之间）。
 * 间距从页面 Token 读取；测试另外断言 Token 仍是 8 / 24，改 Token 掩盖不了问题。
 */

export type SurfaceBox = {
  path: string;
  kind: string;
  text: string;
  section: string | null;
  top: number;
  bottom: number;
  left: number;
  right: number;
};

export type SurfacePair = {
  upper: SurfaceBox;
  lower: SurfaceBox;
  level: "page" | "nested";
  /** 同一列表的重复项 */
  sameGroup: boolean;
  gap: number;
  overlapX: number;
  need: number;
  verdict: "ok" | "overlap" | "touching" | "too-close";
};

export type SurfaceGapReport = {
  tokens: { inner: number; surface: number; focusReach: number };
  surfaces: number;
  pairs: SurfacePair[];
  issues: SurfacePair[];
};

export type ScanOptions = { root?: string; eps?: number };

/** 在页面里执行（page.evaluate），所以函数必须自包含。 */
export function scanSurfaceGaps(opts: ScanOptions = {}): SurfaceGapReport {
  const rootSel = opts.root ?? "main";
  const eps = opts.eps ?? 1;
  const root = document.querySelector(rootSel);
  if (!root) throw new Error(`surface-gap：找不到 ${rootSel}`);
  const rootStyle = getComputedStyle(document.documentElement);
  const token = (name: string) => {
    const v = parseFloat(rootStyle.getPropertyValue(name));
    if (!Number.isFinite(v)) throw new Error(`surface-gap：读不到 Token ${name}`);
    return v;
  };
  // 焦点环 2px + 偏移 3px（Tight Surface 原则 5），不是 Token，写在这里并在说明里注明来源
  const tokens = { inner: token("--sp-2"), surface: token("--sp-5"), focusReach: 5 };
  const fixedHeights = new Set(["--h-tag", "--h-pill", "--h-copy", "--h-filter", "--h-nav-link", "--h-totop", "--h-btn"].map(token));

  // 控件与控件组（分段标签栏是一组控件，不是内容表面）；与 Tight Surface page_check 的 surface-gap 保持一致
  const CONTROL =
    'button, input, select, textarea, summary, label, option, [role="button"], [role="radio"], [role="checkbox"], [role="tab"], [role="switch"], [role="option"], [role="slider"], [role="tablist"], [role="toolbar"], [role="radiogroup"], [role="menubar"], [role="menu"], [role="listbox"]';
  const TABLE = "table, thead, tbody, tfoot, tr, td, th, caption";

  const alpha = (color: string) => {
    if (color === "transparent") return 0;
    const m = color.match(/rgba?\(([^)]+)\)/) ?? color.match(/color\([^ ]+ ([^)]+)\)/);
    if (!m || !m[1]) return 1;
    const parts = m[1].split(/[ ,/]+/).filter(Boolean);
    return parts.length >= 4 ? parseFloat(parts[3]!) : 1;
  };
  const edge = (cs: CSSStyleDeclaration, side: "Top" | "Bottom" | "Left" | "Right") => {
    const w = parseFloat(cs.getPropertyValue(`border-${side.toLowerCase()}-width`));
    const style = cs.getPropertyValue(`border-${side.toLowerCase()}-style`);
    const color = cs.getPropertyValue(`border-${side.toLowerCase()}-color`);
    return w > 0 && style !== "none" && style !== "hidden" && alpha(color) > 0;
  };
  const layered = (el: Element) => {
    for (let n: Element | null = el; n && n !== root; n = n.parentElement) {
      const p = getComputedStyle(n).position;
      if (p === "absolute" || p === "fixed") return true;
    }
    return false;
  };
  const isSurface = (el: Element) => {
    if (el.matches(TABLE) || el.closest(CONTROL)) return false;
    // checkVisibility 把祖先的 display / visibility / opacity 以及 content-visibility: hidden 都算进去：
    // 折叠着的 <details> 里的内容不渲染，getBoundingClientRect 却仍返回布局尺寸（实测 Ablation 页折叠的数据表 549px 高），必须排除
    if (!el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
    const cs = getComputedStyle(el);
    if (cs.display === "contents" || cs.display.startsWith("inline")) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 120 || r.height < 32) return false;
    if (fixedHeights.has(parseFloat(cs.minHeight))) return false;
    if (!(edge(cs, "Top") && edge(cs, "Bottom") && (edge(cs, "Left") || edge(cs, "Right")))) return false;
    return !layered(el);
  };

  const all = [...root.querySelectorAll("*")].filter(isSurface);
  const set = new Set(all);
  const outer = (el: Element) => {
    for (let n = el.parentElement; n && n !== root; n = n.parentElement) if (set.has(n)) return n;
    return root;
  };
  const kind = (el: Element) => `${el.tagName.toLowerCase()}${el.classList[0] ? "." + el.classList[0] : ""}`;
  const path = (el: Element) => {
    const parts: string[] = [];
    for (let n: Element | null = el; n && n !== root && parts.length < 4; n = n.parentElement) {
      const cls = [...n.classList].slice(0, 2).join(".");
      parts.unshift(`${n.tagName.toLowerCase()}${n.id ? "#" + n.id : ""}${cls ? "." + cls : ""}`);
    }
    return parts.join(" > ");
  };
  /** a 与 b 是不是同一列表的重复项：类型相同，且在最近公共祖先下面的那一层包装结构相同。 */
  const signature = (el: Element) => `${el.tagName}.${[...el.classList].join(".")}`;
  const sameList = (a: Element, b: Element) => {
    if (kind(a) !== kind(b)) return false;
    let ca: Element = a;
    while (ca.parentElement && !ca.parentElement.contains(b)) ca = ca.parentElement;
    let cb: Element = b;
    while (cb.parentElement && cb.parentElement !== ca.parentElement) cb = cb.parentElement;
    return signature(ca) === signature(cb);
  };
  const sectionOf = (el: Element) => el.closest("section[aria-labelledby]")?.getAttribute("aria-labelledby") ?? null;
  const y = window.scrollY;
  const x = window.scrollX;
  const box = (el: Element): SurfaceBox => {
    const r = el.getBoundingClientRect();
    return {
      path: path(el),
      kind: kind(el),
      text: (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      section: sectionOf(el),
      top: r.top + y,
      bottom: r.bottom + y,
      left: r.left + x,
      right: r.right + x,
    };
  };

  const groups = new Map<Element, Element[]>();
  for (const el of all) {
    const o = outer(el);
    const g = groups.get(o);
    if (g) g.push(el);
    else groups.set(o, [el]);
  }

  const pairs: SurfacePair[] = [];
  for (const [o, members] of groups) {
    const boxes = members.map((el) => ({ el, b: box(el) }));
    for (const lo of boxes) {
      let best: (typeof boxes)[number] | null = null;
      for (const up of boxes) {
        if (up === lo || up.b.top >= lo.b.top - eps) continue;
        const ov = Math.min(up.b.right, lo.b.right) - Math.max(up.b.left, lo.b.left);
        const narrow = Math.min(up.b.right - up.b.left, lo.b.right - lo.b.left);
        if (ov < narrow / 2) continue;
        if (!best || up.b.bottom > best.b.bottom) best = up;
      }
      if (!best) continue;
      const attached = best.el.closest("[data-surface-attached]");
      if (attached && attached.contains(lo.el)) continue;
      const gap = lo.b.top - best.b.bottom;
      const overlapX = Math.min(best.b.right, lo.b.right) - Math.max(best.b.left, lo.b.left);
      const level = o === root ? "page" : "nested";
      const sameGroup = sameList(best.el, lo.el);
      const need = sameGroup ? tokens.focusReach + 1 : level === "nested" ? tokens.inner : tokens.surface;
      const verdict = gap < -eps ? "overlap" : gap <= eps ? "touching" : gap < need - eps ? "too-close" : "ok";
      pairs.push({ upper: best.b, lower: lo.b, level, sameGroup, gap: Math.round(gap * 100) / 100, overlapX, need, verdict });
    }
  }
  return { tokens, surfaces: all.length, pairs, issues: pairs.filter((p) => p.verdict !== "ok") };
}

/** 回到页首、等动画和字体稳定后扫描。 */
export async function scanPage(page: Page, opts: ScanOptions = {}) {
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== "running"),
  );
  return page.evaluate(scanSurfaceGaps, opts);
}

/** 失败信息：每条一行，写明位置、实测与要求。 */
export function describeIssues(issues: SurfacePair[]) {
  return issues
    .map(
      (p) =>
        `${p.verdict} G=${p.gap}px（要求 ≥ ${p.need}px，${p.sameGroup ? "同一列表的重复项" : p.level === "page" ? "页面一级" : "表面内部"}）` +
        ` §${p.upper.section ?? "-"}\n    上：${p.upper.path}「${p.upper.text}」\n    下：${p.lower.path}「${p.lower.text}」`,
    )
    .join("\n");
}

/** 扫描并断言没有问题；失败时列出每一对的位置与实测值。 */
export async function expectSurfaceGaps(page: Page, label: string, opts: ScanOptions = {}) {
  const r = await scanPage(page, opts);
  expect(r.surfaces, `${label}：页面上应能识别出独立表面`).toBeGreaterThan(0);
  expect(r.issues, `${label}：相邻独立表面间距\n${describeIssues(r.issues)}`).toEqual([]);
  return r;
}

/**
 * 把页面里会增加表面的折叠内容全部打开：<details>、课内练习的逐级提示与答案、题卡提示。
 * 用 DOM 点击而不是逐个定位，每轮之后等一帧让 React 渲染，直到没有可点的为止。
 */
export async function expandAll(page: Page) {
  await page.evaluate(() => document.querySelectorAll("main details").forEach((d) => ((d as HTMLDetailsElement).open = true)));
  for (let round = 0; round < 8; round++) {
    const clicked = await page.evaluate(() => {
      const buttons = [...document.querySelectorAll<HTMLButtonElement>("main button:not([disabled])")].filter((b) => {
        const t = b.textContent ?? "";
        return /展开第 \d+ 级提示|看第 \d+ 级提示/.test(t) || (t.includes("查看答案") && b.getAttribute("aria-expanded") === "false");
      });
      buttons.forEach((b) => b.click());
      return buttons.length;
    });
    if (clicked === 0) return;
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  }
}
