import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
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
  await page.goto("/learn/day4#s-lab");
  await expect(page.locator("#s-lab")).toBeInViewport();
  await expect(page.getByRole("heading", { level: 1 })).toContainText("MoE");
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
