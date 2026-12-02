import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";
import { expectNoHorizontalScroll, open, ROUTES } from "./helpers";

for (const route of ROUTES) {
  test(`${route} 可访问、无控制台错误、不横向溢出`, async ({ page }) => {
    const errors = await open(page, route);
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("main#main")).toBeVisible();
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
  });
}

test("深链接直达课程章节", async ({ page }) => {
  for (const fragment of ["s-lab", "%73-lab"]) {
    // Top-level navigations exercise cold document loads even when the path is the same.
    await page.goto("about:blank");
    await page.goto(`/learn/day4#${fragment}`);
    await expect(page.locator("#s-lab")).toBeInViewport();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("MoE");
  }
});

async function holdClientEntry(page: Page) {
  let release = () => {};
  const hydration = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/assets/index-*.js", async (route) => {
    await hydration;
    await route.continue();
  });
  return release;
}

test("编码深链接的首次滚动就定位到目标章节", async ({ page }) => {
  await page.addInitScript(() => {
    function recordFirstScroll() {
      const target = document.getElementById("s-lab");
      if (!target || scrollY <= 0) return;
      const { top, bottom } = target.getBoundingClientRect();
      document.documentElement.dataset.firstFragmentScroll = String(top < innerHeight && bottom > 0);
      removeEventListener("scroll", recordFirstScroll);
    }
    addEventListener("scroll", recordFirstScroll, { passive: true });
  });

  // Hold the async client entry so this observes the browser's initial SSR scroll.
  const releaseHydration = await holdClientEntry(page);
  try {
    await page.goto("/learn/day4#%73-lab", { waitUntil: "domcontentloaded" });
    await expect(page.locator("html")).toHaveAttribute("data-first-fragment-scroll", "true");
    await expect(page.locator("#s-lab")).toBeInViewport();
  } finally {
    releaseHydration();
  }
  await expect(page).toHaveURL(/#s-lab$/);
  await expect(page.locator("#s-lab")).toBeInViewport();
});

test("深链接 hydration 保留用户已改变的滚动位置", async ({ page, isMobile }) => {
  await page.emulateMedia({ colorScheme: "light" });
  const target = page.locator("#s-lab");
  const releaseHydration = await holdClientEntry(page);
  try {
    await page.goto("/learn/%64ay4?ref=course%20notes#%73-lab", { waitUntil: "domcontentloaded" });
    await expect(target).toBeInViewport();
    await page.keyboard.press("PageUp");
    // Use the same user-selected offset across the emulated keyboard scroll implementations.
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await expect(target).not.toBeInViewport();
  } finally {
    releaseHydration();
  }
  await expect(page).toHaveURL(/\/learn\/day4\?ref=course\+notes#s-lab$/);
  await expect(page.locator(".theme-btn")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("html")).toHaveCSS("scroll-behavior", "smooth");
  await expect(target).not.toBeInViewport();

  if (isMobile) await page.getByRole("button", { name: "课程目录" }).click();
  await page.getByRole("link", { name: "问题与直觉" }).click();
  await expect(page).toHaveURL(/#s-intuition$/);
  await expect(page.locator("#s-intuition")).toBeInViewport();
});

test("未知或无效的深链接片段保留页面起点", async ({ page }) => {
  for (const fragment of ["no-such-section", "%E0%A4%A"]) {
    await page.goto("about:blank");
    expect(await open(page, `/learn/day4#${fragment}`)).toEqual([]);
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport();
    expect(await page.evaluate(() => scrollY)).toBe(0);
  }
});

test("没有片段的课程页面前进和返回时恢复滚动位置", async ({ page }) => {
  await open(page, "/learn/day3");
  const next = page.getByRole("link", { name: /下一课：MoE/ });
  const offset = () => page.evaluate(() => scrollY);
  await next.scrollIntoViewIfNeeded();
  const day3Offset = await offset();
  expect(day3Offset).toBeGreaterThan(0);
  await next.click();
  await expect(page).toHaveURL(/\/learn\/day4$/);
  await expect.poll(offset).toBe(0);

  await page.locator("#s-lab-h").scrollIntoViewIfNeeded();
  const day4Offset = await offset();
  expect(day4Offset).toBeGreaterThan(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/learn\/day3$/);
  await expect.poll(async () => Math.abs((await offset()) - day3Offset)).toBeLessThan(3);
  await page.goForward();
  await expect(page).toHaveURL(/\/learn\/day4$/);
  await expect.poll(async () => Math.abs((await offset()) - day4Offset)).toBeLessThan(3);
});

test("不存在的地址返回 404 页面：与其他页面同一骨架，有唯一的 h1、导航与回到总览的链接，axe 零违规", async ({ page }) => {
  for (const path of ["/learn/day9", "/lab/nope", "/nope"]) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("这个地址没有对应的页面");
    await expect(page.locator("h1")).toHaveCount(1);
    await expect(page.locator("main#main")).toBeVisible();
    await expect(page.getByRole("link", { name: "跳到正文" })).toBeAttached();
    await expect(page.getByRole("main").getByRole("link", { name: "返回学习总览" })).toBeVisible();
  }
  const result = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
  expect(result.violations.map((v) => v.id)).toEqual([]);
  await page.getByRole("main").getByRole("link", { name: "返回学习总览" }).click();
  await expect(page).toHaveURL(/\/$/);
});

test("从首页进入课程与实验，前后课程导航可用", async ({ page, isMobile }) => {
  await open(page, "/");
  await page.getByRole("link", { name: /DAY 3/ }).first().click();
  await expect(page).toHaveURL(/\/learn\/day3$/);
  await page.getByRole("link", { name: /下一课：MoE/ }).click();
  await expect(page).toHaveURL(/\/learn\/day4$/);
  if (!isMobile) {
    await page
      .getByRole("navigation", { name: "主导航" })
      .getByRole("link", { name: /实验室/ })
      .click();
    await expect(page).toHaveURL(/\/lab$/);
  }
});

test("键盘可以到达跳转链接，焦点环可见", async ({ page, browserName }) => {
  await open(page, "/");
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveText("跳到正文");
  const outline = await focused.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe("solid");
});

test("顶部导航在任何宽度都能用：桌面显示链接行；≤1024px 显示菜单按钮，抽屉列出全部入口并能跳转", async ({ page, isMobile }) => {
  for (const path of ["/", "/lab", "/review", "/workbench", "/assessment", "/references"]) {
    await open(page, path);
    const menu = page.locator("header.nav").getByRole("button", { name: "打开菜单" });
    const row = page.getByRole("navigation", { name: "主导航", exact: true });
    if (!isMobile) {
      await expect(row.getByRole("link")).toHaveCount(7);
      await expect(row.getByRole("link").first()).toBeVisible();
      await expect(menu).toBeHidden();
      continue;
    }
    await expect(menu, path).toBeVisible();
    await expectNoHorizontalScroll(page);
    await menu.click();
    const drawer = page.getByRole("navigation", { name: "主导航（菜单）" });
    await expect(drawer.getByRole("link")).toHaveCount(7);
    await expect(drawer.locator('[aria-current="page"]')).toHaveCount(1);
    await expectNoHorizontalScroll(page);
  }
  if (isMobile) {
    // 从抽屉跳转：到达目标页，抽屉自动收起
    await page
      .getByRole("navigation", { name: "主导航（菜单）" })
      .getByRole("link", { name: /实验室/ })
      .click();
    await expect(page).toHaveURL(/\/lab$/);
    await expect(page.getByRole("navigation", { name: "主导航（菜单）" })).toBeHidden();
    await expect(page.locator("header.nav").getByRole("button", { name: "打开菜单" })).toBeVisible();
  }
});
