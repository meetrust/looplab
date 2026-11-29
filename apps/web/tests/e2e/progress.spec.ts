import { expect, test } from "@playwright/test";
import { open } from "./helpers";

test("浏览进度与能力自评分开记录，刷新后保留，可清除", async ({ page }) => {
  await open(page, "/learn/day3");
  const btn = page.locator("#s-intuition").getByRole("button", { name: "标记本节已读" });
  await btn.click();
  await page.locator("#s-criteria").getByRole("checkbox").first().click();
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator("#s-intuition").getByRole("button", { name: "已读，取消标记" })).toBeVisible();
  await expect(page.locator(".toc-meta")).toContainText("浏览：1 / 7 节");
  await expect(page.locator(".toc-meta")).toContainText("掌握自评：1 / 5 项");

  await open(page, "/");
  await expect(page.locator("a.path-item", { hasText: "DAY 3" }).getByRole("img", { name: "浏览 1 / 7 节" })).toBeVisible();
  await expect(page.getByRole("link", { name: /继续学习：Transformer/ })).toBeVisible();

  await page.getByRole("button", { name: "清除全部学习记录" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "删除全部记录" }).click();
  await expect(page.locator("a.path-item", { hasText: "DAY 3" }).getByRole("img", { name: "浏览 0 / 7 节" })).toBeVisible();
  const stored = await page.evaluate(() => localStorage.getItem("looplab:progress"));
  expect(stored).toBeNull();
});

test("损坏的本地记录被备份并重置", async ({ page }) => {
  await page.goto("/");
  await page.evaluate(() => localStorage.setItem("looplab:progress", "{broken"));
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.getByText("旧记录无法读取，已重新开始")).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("looplab:progress:backup"))).toBe("{broken");
});

test("预备诊断：作答后给出解析与复习建议，并持久化", async ({ page }) => {
  await open(page, "/");
  const q = page.locator(".predict").filter({ hasText: "Q01" });
  await q.getByRole("radio").nth(1).click();
  await expect(q.getByRole("status")).toContainText("回答不对");
  await expect(page.getByRole("link", { name: "先复习：预备模块" })).toBeVisible();
  await q.getByRole("button", { name: /展开第 1 级提示/ }).click();
  await expect(q.getByLabel("提示")).toContainText("HINT 1");
  await page.reload({ waitUntil: "networkidle" });
  await expect(q.getByRole("status")).toContainText("回答不对");
});

test("提示逐级展开，答案默认折叠，查看后记录状态", async ({ page }) => {
  await open(page, "/learn/day3");
  const drill = page.getByRole("region", { name: /为什么除以/ });
  await expect(drill.locator(".answer")).toHaveCount(0);
  await drill.getByRole("button", { name: /展开第 1 级提示/ }).click();
  await expect(drill.locator(".hint-list li")).toHaveCount(1);
  await drill.getByRole("button", { name: "查看答案" }).click();
  await expect(drill.locator(".answer")).toBeVisible();
  await expect(drill).toContainText("已看答案");
});
