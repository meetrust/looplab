/**
 * Tight Surface 交付验收清单的自动化部分（本项目自己的实现，规则取自设计系统 qa.md 与 page_check 的说明）：
 * 文字排版、占位残留、按钮文案、可见标签、控件高度、行长、贴边、溢出、减弱动效、默认可读。
 */
import { expect, type Page, test } from "@playwright/test";
import { expectPrevNextAlike, open, ROUTES } from "./helpers";

const CJK = "\\u4e00-\\u9fff\\u3400-\\u4dbf";
const GENERIC = ["了解更多", "查看更多", "更多", "详情", "点击这里", "提交", "确定", "确认", "是", "否", "OK", "Submit", "Learn more"];
const HEIGHTS = new Set([20, 26, 28, 36, 40, 44, 48]);

/** 可见正文文本（排除代码、公式、输入框与 aria-hidden 装饰）。 */
async function visibleText(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const out: string[] = [];
    const skip = (el: Element | null): boolean => {
      for (let e = el; e; e = e.parentElement) {
        if (e.matches("code, pre, .katex, input, textarea, script, style, svg, [aria-hidden='true'], .term, .mat, .tok-chip")) return true;
      }
      return false;
    };
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const t = n.textContent ?? "";
      if (!t.trim() || skip(n.parentElement)) continue;
      const el = n.parentElement!;
      if (!el.offsetParent && getComputedStyle(el).position !== "fixed") continue;
      out.push(t);
    }
    return out;
  });
}

for (const route of ROUTES) {
  test(`排版与文案规则：${route}`, async ({ page }) => {
    await open(page, route);
    const texts = await visibleText(page);
    const problems: string[] = [];
    const rules: [RegExp, string][] = [
      [new RegExp(`[${CJK}][A-Za-z0-9]|[A-Za-z0-9][${CJK}]`), "中英文 / 数字之间缺空格"],
      [new RegExp(`[${CJK}][ \\u3000]+[${CJK}]`), "汉字之间有空格"],
      [new RegExp(`[${CJK}][,;:!?]|[,;:!?][${CJK}]`), "中文里用了半角标点"],
      [new RegExp(`[${CJK}]"|"[${CJK}]`), "中文里用了 ASCII 引号"],
      [/　/, "全角空格"],
      [/[☀-➿\u{1F300}-\u{1FAFF}]/u, "emoji 或字符图标"],
      [/lorem ipsum|\bTODO\b|\bTBD\b|\bFIXME\b|待补充|待定|此处填写|example\.com/i, "占位残留"],
    ];
    // 同一文本节点内检查；跨节点（如“第 <b>3</b> 个”）由组件自行保证空格
    for (const t of texts) {
      for (const [re, why] of rules) {
        const m = re.exec(t);
        if (m) problems.push(`${why}：…${t.slice(Math.max(0, m.index - 8), m.index + 10)}…`);
      }
    }
    expect([...new Set(problems)]).toEqual([]);
  });
}

for (const route of ["/", "/learn/day3", "/lab/moe", "/lab/architecture", "/lab/ablation", "/assessment", "/references", "/workbench"]) {
  test(`控件、链接、标签与行长：${route}`, async ({ page, isMobile }) => {
    await open(page, route);
    const r = await page.evaluate(
      ({ generic, mobile }) => {
        const issues: string[] = [];
        const visible = (el: Element) => (el as HTMLElement).offsetParent !== null || getComputedStyle(el).position === "fixed";
        // 1 链接
        for (const a of document.querySelectorAll("a")) {
          const h = a.getAttribute("href");
          if (h === null || h === "" || h === "#" || h.startsWith("javascript:")) issues.push(`空链接：${a.textContent}`);
        }
        // 2 按钮文案与高度
        const heights: Record<string, number> = {};
        for (const b of document.querySelectorAll("button, a.btn, a.act, .cn-button")) {
          if (!visible(b)) continue;
          const label = (b.textContent ?? "").trim();
          if (generic.includes(label)) issues.push(`通用按钮文案：${label}`);
          if (b.closest(".cn-tabs-list, .seg, .cn-slider-root")) continue;
          if ((b as HTMLElement).matches(".cn-switch, .cn-checkbox, .cn-radio-group-item")) continue;
          const h = Math.round(b.getBoundingClientRect().height);
          heights[`${b.className}|${h}`] = h;
          if (![20, 26, 28, 36, 40, 44, 48].includes(h)) issues.push(`控件高度 ${h}px：${b.className} ${label.slice(0, 16)}`);
        }
        // 3 表单字段必须有可见标签（label 元素或 aria-labelledby 指向可见文本）
        for (const f of document.querySelectorAll("input:not([type=hidden]), textarea, select")) {
          if (!visible(f) && !(f as HTMLInputElement).closest(".cn-slider-root")) continue;
          const input = f as HTMLInputElement;
          const viaLabel = [...(input.labels ?? [])].some((l) => visible(l) && l.textContent?.trim());
          const ids = (f.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
          const viaIds =
            ids.length > 0 &&
            ids.every((id) => {
              const el = document.getElementById(id);
              return el && el.textContent?.trim();
            });
          if (!viaLabel && !viaIds) issues.push(`字段没有可见标签：${f.outerHTML.slice(0, 80)}`);
        }
        // 4 正文行长 ≤ 75ch：在元素自身的字体下量出 75ch 的实际宽度再比较（ch 随字体度量变化，不用固定换算）
        // 选项文字与勾选框标签也是正文；按每个元素自己的字号量
        for (const p of document.querySelectorAll("main p, main li, main .choice-text, main .checklist label > span:not(.cn-checkbox)")) {
          if (
            !visible(p) ||
            p.matches(".eyebrow") ||
            p.closest("table, .term, .tbl, figcaption, .fig-key, .bars, .kv, nav, .path-item, .lab-card")
          )
            continue;
          const cs = getComputedStyle(p);
          const probe = document.createElement("span");
          probe.style.cssText = "position:absolute;visibility:hidden;display:block;width:75ch;font:inherit";
          p.appendChild(probe);
          const limit = probe.getBoundingClientRect().width;
          probe.remove();
          const w = p.getBoundingClientRect().width - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight);
          if (w > limit + 1)
            issues.push(`行长超过 75ch：${(p.textContent ?? "").slice(0, 20)}（${Math.round(w)}px > ${Math.round(limit)}px）`);
        }
        // 5 窄屏贴边：文字距屏幕左右 ≥ 16px（横向滚动容器内除外）
        if (mobile) {
          for (const el of document.querySelectorAll("main p, main h1, main h2, main h3, main li")) {
            if (!visible(el) || el.closest(".tbl, .term, .mat-wrap, .math-body, .cn-tabs-list")) continue;
            const r = el.getBoundingClientRect();
            if (r.width && (r.left < 15.5 || window.innerWidth - r.right < 15.5))
              issues.push(`贴边：${(el.textContent ?? "").slice(0, 16)}`);
          }
        }
        return { issues, heights: Object.values(heights) };
      },
      { generic: GENERIC, mobile: isMobile },
    );
    expect(r.issues).toEqual([]);
    for (const h of r.heights) expect(HEIGHTS.has(h), `控件高度 ${h}px 不在 20 / 26 / 28 / 36 / 40 / 44 / 48 档位内`).toBe(true);
  });
}

test("减弱动效：无过渡、无动画、无平滑滚动；入场后文字可读", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await open(page, "/lab/moe");
  const r = await page.evaluate(() => {
    const running = document.getAnimations().filter((a) => a.playState === "running").length;
    const smooth = getComputedStyle(document.documentElement).scrollBehavior;
    const dims = [...document.querySelectorAll("main *")].filter((el) => {
      if (!(el as HTMLElement).innerText?.trim() || el.closest("[aria-hidden='true']")) return false;
      let o = 1;
      for (let e: Element | null = el; e; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
      return o < 0.2;
    }).length;
    return { running, smooth, dims };
  });
  expect(r).toEqual({ running: 0, smooth: "auto", dims: 0 });
  await ctx.close();
});

test("一组内至多一个主操作", async ({ page }) => {
  for (const route of ["/", "/lab/ablation", "/workbench"]) {
    await open(page, route);
    const groups = await page.evaluate(() => {
      const prim = [...document.querySelectorAll(".cn-button-variant-primary, .act.primary, .btn.video")];
      const owners = prim.map((p) => p.closest(".btn-row, form, fieldset, .card, .field, [role=dialog]") ?? p.parentElement);
      return owners.length - new Set(owners).size;
    });
    expect(groups, route).toBe(0);
  }
});

test("课程侧栏：相邻项的高亮与焦点环互不重叠，当前章节的圆点留在行内", async ({ page, isMobile }) => {
  await open(page, "/learn/day3");
  if (isMobile) {
    await page.getByRole("button", { name: "课程目录" }).click();
    const drawer = page.getByRole("complementary", { name: "课程目录" });
    // 抽屉滑动时，WebKit 的 Range 与元素边框可能取到不同动画帧的坐标。
    await expect(drawer).toHaveCSS("transform", "none");
  }
  const course = page.getByRole("navigation", { name: "课程列表" });
  const geo = await course.evaluate((nav) => {
    const links = [...nav.querySelectorAll("a")];
    const rects = links.map((a) => a.getBoundingClientRect());
    const s = getComputedStyle(links[0]!);
    // 焦点环伸出元素边缘的距离 = 偏移 + 线宽（:focus-visible 的规格，2px + 3px）
    const ring = 3 + 2;
    const gaps = rects.slice(1).map((b, i) => b.top - rects[i]!.bottom);
    const subText = [...nav.querySelectorAll(".sub a")].map((a) => {
      const r = document.createRange();
      r.selectNodeContents(a);
      const textOffset = r.getBoundingClientRect().left - a.getBoundingClientRect().left;
      const dot = getComputedStyle(a, "::before");
      return {
        rawOffset: textOffset,
        textOffset: Math.round(textOffset),
        dotWidth: dot.width,
        dotPosition: dot.position,
        active: a.classList.contains("active"),
      };
    });
    return {
      ring,
      minGap: Math.min(...gaps),
      maxGap: Math.max(...gaps),
      radius: s.borderRadius,
      subText: [...new Set(subText.map((item) => item.textOffset))],
      rawTextOffsets: subText,
      dpr: devicePixelRatio,
      fonts: document.fonts.status,
      drawerTransform: getComputedStyle(nav.closest("aside")!).transform,
    };
  });
  await test.info().attach("sidebar-geometry", { body: JSON.stringify(geo), contentType: "application/json" });
  // 间距统一，且大于焦点环伸出的距离：任何一项的焦点环都不会压到相邻项
  expect(geo.minGap).toBe(geo.maxGap);
  expect(geo.minGap).toBeGreaterThan(geo.ring);
  // 当前章节与其他章节的文字起点一致（圆点没有被拽出行外）
  expect(geo.subText).toHaveLength(1);
  if (!isMobile) {
    // 悬停当前课仍保留选中的底色
    // rgba(…) 与 color(srgb …) 两种写法统一成 0–255 的 RGBA，再比较
    const bg = () =>
      course.locator('a[aria-current="page"]').evaluate((el) => {
        const c = getComputedStyle(el).backgroundColor;
        const n = (c.match(/[\d.]+/g) ?? []).map(Number);
        const rgb = c.startsWith("color(") ? n.slice(0, 3).map((v) => v * 255) : n.slice(0, 3);
        return [...rgb.map(Math.round), n[3] ?? 1].join(",");
      });
    const rest = await bg();
    await course.locator('a[aria-current="page"]').hover();
    await page.waitForTimeout(400);
    expect(await bg()).toBe(rest);
  }
});

test("上一题与下一题是同一种按钮：预备诊断与关卡", async ({ page }) => {
  await open(page, "/");
  await expectPrevNextAlike(page, page.locator(".diag-main"));
  await open(page, "/learn/day1");
  const sec = page.locator("#s-checkpoint");
  await sec.scrollIntoViewIfNeeded();
  await sec.getByRole("button", { name: "开始关卡" }).click();
  await expectPrevNextAlike(page, sec);
});

test("@visual 首页截图基线", async ({ page }) => {
  await open(page, "/");
  await expect(page).toHaveScreenshot("home.png", { fullPage: false });
});

test("@visual Architecture Builder 截图基线", async ({ page }) => {
  await open(page, "/lab/architecture");
  await expect(page.locator(".lab")).toHaveScreenshot("architecture.png");
});
