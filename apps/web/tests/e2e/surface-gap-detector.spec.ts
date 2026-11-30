import { expect, test, type Page } from "@playwright/test";
import { scanSurfaceGaps, type SurfacePair } from "./surface-gap";

/**
 * 检测器自身的正反例（报告 §8.2 的 fixture 清单）：每个反例必须被抓到、判成正确的类别；
 * 每个正例必须不报。只用最小的 HTML 与 Token，不依赖站点样式。
 */

const TOKENS = `
  :root { --sp-2: 8px; --sp-3: 12px; --sp-5: 24px; --h-tag: 20px; --h-pill: 26px; --h-copy: 28px; --h-filter: 36px;
          --h-nav-link: 40px; --h-totop: 44px; --h-btn: 48px; --rule: #243049; --panel: #111723; --void: #0a0d14; }
  [data-theme="day"] { --rule: #dfe4ec; --panel: #ffffff; --void: #f4f6f9; }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--void); font: 14px/1.6 sans-serif; }
  main { width: 640px; padding: 16px; }
  a.card { display: block; }
  .card, .note, .fig { border: 1px solid var(--rule); border-radius: 12px; background: var(--panel); padding: 16px; min-height: 64px; }
  .stack { display: flex; flex-direction: column; gap: 12px; }
  .stack.lg { gap: 24px; }
  ul { list-style: none; margin: 0; padding: 0; }
`;

async function scan(page: Page, body: string, opts: { width?: number; theme?: "day" } = {}) {
  await page.setViewportSize({ width: opts.width ?? 800, height: 900 });
  await page.setContent(
    `<!doctype html><html${opts.theme ? ` data-theme="${opts.theme}"` : ""}><head><style>${TOKENS}</style></head><body><main>${body}</main></body></html>`,
  );
  return page.evaluate(scanSurfaceGaps, {});
}

const verdicts = (issues: SurfacePair[]) => issues.map((p) => `${p.verdict}:${p.upper.kind}->${p.lower.kind}`);

test.describe("surface-gap 检测器", () => {
  test.skip(({ isMobile }) => isMobile, "检测器与视口仿真无关，只在桌面跑一遍");

  test("正例：同一容器 sp-5 间距不报", async ({ page }) => {
    const r = await scan(page, `<div class="stack lg"><div class="card">A</div><div class="card">B</div><div class="note">N</div></div>`);
    expect(r.pairs).toHaveLength(2);
    expect(r.issues).toEqual([]);
  });

  test("反例：边框相接（G = 0）", async ({ page }) => {
    const r = await scan(page, `<section><div class="card">A</div><div class="note">N</div></section>`);
    expect(verdicts(r.issues)).toEqual(["touching:div.card->div.note"]);
  });

  test("反例：负间距（纵向重叠）", async ({ page }) => {
    const r = await scan(page, `<section><div class="card">A</div><div class="note" style="margin-top:-8px">N</div></section>`);
    expect(verdicts(r.issues)).toEqual(["overlap:div.card->div.note"]);
    expect(r.issues[0]!.gap).toBe(-8);
  });

  test("反例：跨无边框包装层的相接（本次缺陷的形态）", async ({ page }) => {
    const r = await scan(
      page,
      `<section><h2>标题</h2><div class="stack lg"><article class="card">A</article><article class="card">B</article></div><div class="note">N</div></section>`,
    );
    expect(verdicts(r.issues)).toEqual(["touching:article.card->div.note"]);
  });

  test("反例：不同类型的表面只隔 sp-3（页面一级要求 sp-5）", async ({ page }) => {
    const r = await scan(
      page,
      `<div class="stack"><details class="card" open><summary>Q</summary>…</details><div class="note">N</div></div>`,
    );
    expect(verdicts(r.issues)).toEqual(["too-close:details.card->div.note"]);
    expect(r.issues[0]!.need).toBe(24);
  });

  test("正例：同一列表的重复项（含 li 包装）用紧凑间距不报", async ({ page }) => {
    const r = await scan(
      page,
      `<ul class="stack"><li><a class="card" href="#a">A</a></li><li><a class="card" href="#b">B</a></li><li><a class="card" href="#c">C</a></li></ul>
       <div class="stack" style="margin-top:24px"><details class="card"><summary>1</summary></details><details class="card"><summary>2</summary></details></div>`,
    );
    expect(r.issues).toEqual([]);
    expect(r.pairs.filter((p) => p.sameGroup)).toHaveLength(3);
  });

  test("反例：重复项之间小于焦点环外伸（5px）", async ({ page }) => {
    const r = await scan(page, `<div class="stack" style="gap:4px"><div class="card">A</div><div class="card">B</div></div>`);
    expect(verdicts(r.issues)).toEqual(["too-close:div.card->div.card"]);
    expect(r.issues[0]!.need).toBe(6);
  });

  test("正例：合法嵌套（提醒在卡片里，按内边距隔开）不报", async ({ page }) => {
    const r = await scan(page, `<div class="card"><div class="note">内部提醒</div><p>正文</p></div>`);
    expect(r.issues).toEqual([]);
    expect(r.pairs).toEqual([]);
  });

  test("反例：表面内部两块相接", async ({ page }) => {
    const r = await scan(page, `<div class="card"><div class="note">a</div><div class="note">b</div></div>`);
    expect(verdicts(r.issues)).toEqual(["touching:div.note->div.note"]);
    expect(r.issues[0]!.level).toBe("nested");
  });

  test("正例：声明 data-surface-attached 的贴合分段组不报；去掉声明就报", async ({ page }) => {
    const group = (attr: string) =>
      `<div ${attr}><div class="card" style="border-radius:12px 12px 0 0">上段</div><div class="card" style="border-radius:0 0 12px 12px;margin-top:-1px">下段</div></div>`;
    expect((await scan(page, group("data-surface-attached"))).issues).toEqual([]);
    expect(verdicts((await scan(page, group(""))).issues)).toEqual(["touching:div.card->div.card"]);
  });

  test("正例：并排卡片不做纵向比较", async ({ page }) => {
    const r = await scan(
      page,
      `<div style="display:grid;grid-template-columns:1fr 1fr;gap:16px"><div class="card">A</div><div class="note">B</div></div>`,
    );
    expect(r.pairs).toEqual([]);
  });

  test("正例：隐藏元素不参与（display:none、visibility:hidden、hidden、opacity:0）", async ({ page }) => {
    const r = await scan(
      page,
      `<section><div class="card">A</div><div class="note" style="visibility:hidden">h</div><div class="note" hidden>x</div>
       <div class="note" style="display:none">y</div><div class="note" style="opacity:0">z</div></section>`,
    );
    expect(r.surfaces).toBe(1);
    expect(r.issues).toEqual([]);
  });

  test("正例：折叠着的 <details> 里的内容不参与；展开后参与", async ({ page }) => {
    const body = (open: string) =>
      `<section><details${open} style="border:0"><summary>展开</summary><div class="card">表格</div><div class="note">提醒</div></details><div class="note">外面</div></section>`;
    const closed = await scan(page, body(""));
    expect(closed.surfaces).toBe(1);
    expect(closed.issues).toEqual([]);
    const opened = await scan(page, body(" open"));
    expect(verdicts(opened.issues)).toEqual(["touching:div.card->div.note", "touching:div.note->div.note"]);
  });

  test("正例：控件、固定高度的芯片与规格条、绝对定位浮层不算表面", async ({ page }) => {
    const r = await scan(
      page,
      `<section>
         <div class="card">A</div>
         <button style="display:block;width:200px;height:40px;border:1px solid red">按钮</button>
         <div style="width:200px;min-height:var(--h-pill);border:1px solid red">规格条换行后变高<br>第二行<br>第三行</div>
         <div style="position:relative"><div class="card" style="position:absolute;top:-30px;width:300px">浮层</div></div>
       </section>`,
    );
    expect(r.surfaces).toBe(1);
    expect(r.issues).toEqual([]);
  });

  test("正例：分段标签栏是控件组，与它的面板隔 sp-3 不报", async ({ page }) => {
    const r = await scan(
      page,
      `<div class="stack"><div role="tablist" aria-label="视图" style="display:flex;gap:2px;padding:3px;border:1px solid var(--rule);border-radius:8px;width:300px">
         <button role="tab" aria-selected="true" style="height:28px">图</button><button role="tab" aria-selected="false" style="height:28px">表</button></div>
       <div class="card" role="tabpanel">面板</div></div>`,
    );
    expect(r.surfaces).toBe(1);
    expect(r.issues).toEqual([]);
  });

  test("窄屏重排：并排时不报，单列堆叠后不同类型只隔 sp-3 要报", async ({ page }) => {
    const body = `<style>.duo{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media (max-width:600px){.duo{grid-template-columns:minmax(0,1fr)}}</style>
      <div class="duo"><div class="card">卡片</div><figure class="fig" style="margin:0">图</figure></div>`;
    expect((await scan(page, body, { width: 800 })).issues).toEqual([]);
    expect(verdicts((await scan(page, body, { width: 500 })).issues)).toEqual(["too-close:div.card->figure.fig"]);
  });

  test("两套主题结果一致：只换颜色不换几何", async ({ page }) => {
    const body = `<section><div class="stack lg"><div class="card">A</div></div><div class="note">N</div></section>`;
    const night = await scan(page, body);
    const day = await scan(page, body, { theme: "day" });
    expect(verdicts(day.issues)).toEqual(verdicts(night.issues));
    expect(verdicts(night.issues)).toEqual(["touching:div.card->div.note"]);
  });
});
