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

test("键盘可以到达跳转链接，焦点环可见", async ({ page }) => {
  await open(page, "/");
  await page.keyboard.press("Tab");
  const focused = page.locator(":focus");
  await expect(focused).toHaveText("跳到正文");
  const outline = await focused.evaluate((el) => getComputedStyle(el).outlineStyle);
  expect(outline).toBe("solid");
});
