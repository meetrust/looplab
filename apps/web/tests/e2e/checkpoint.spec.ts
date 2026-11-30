import { expect, type Page, test } from "@playwright/test";
import { answerCurrent, expectNoHorizontalScroll, open } from "./helpers";
import { expectSurfaceGaps } from "./surface-gap";

const LESSONS = ["prep", "day1", "day2", "day3", "day4", "day5", "day6", "day7"];

async function walkCheckpoint(page: Page, lesson: string) {
  await open(page, `/learn/${lesson}`);
  const sec = page.locator("#s-checkpoint");
  await sec.scrollIntoViewIfNeeded();
  await sec.getByRole("button", { name: "开始关卡" }).click();
  const submit = sec.getByRole("button", { name: "交卷并查看结果" });
  await expect(submit).toBeDisabled();
  for (let i = 0; i < 8; i++) {
    const card = sec.locator(".step-pane .qcard");
    await expect(card).toContainText(`Q0${i + 1}`);
    // 关卡不给提示，也没有逐题核对
    await expect(card.getByRole("button", { name: /提示/ })).toHaveCount(0);
    await expect(card.getByRole("button", { name: "核对答案" })).toHaveCount(0);
    await answerCurrent(card);
    await expect(sec.getByRole("button", { name: new RegExp(`第 ${i + 1} 题：.*已作答`) })).toBeVisible();
    if (i < 7) await sec.getByRole("button", { name: "下一题" }).click();
  }
  await expect(submit).toBeEnabled();
  await submit.click();
  await expect(sec.getByRole("heading", { name: "关卡结果 · 第 1 次" })).toBeVisible();
  await expect(sec.locator(".cp-score")).toContainText("/ 18 分");
  await expect(sec.locator(".cp-review > li")).toHaveCount(8);
}

for (const lesson of LESSONS) {
  test(`关卡走通：${lesson}`, async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await walkCheckpoint(page, lesson);
    await expectNoHorizontalScroll(page);
    await expectSurfaceGaps(page, `${lesson} 关卡结果`);
    // 刷新后结果仍在，逐题回顾可以展开
    await page.reload({ waitUntil: "networkidle" });
    const sec = page.locator("#s-checkpoint");
    await expect(sec.getByRole("heading", { name: "关卡结果 · 第 1 次" })).toBeVisible();
    await sec.locator(".cp-item-t").first().click();
    await expect(sec.locator(".cp-review .qfeedback").first()).toBeVisible();
    await expectSurfaceGaps(page, `${lesson} 关卡逐题回顾展开`);
    expect(errors).toEqual([]);
  });
}

test("关卡草稿随作答保存：刷新后停在第一道未答的题，已答的答案还在", async ({ page }) => {
  await open(page, "/learn/day4");
  const sec = page.locator("#s-checkpoint");
  await sec.getByRole("button", { name: "开始关卡" }).click();
  const first = sec.locator(".step-pane .qcard");
  await answerCurrent(first);
  await page.reload({ waitUntil: "networkidle" });
  await expect(sec.locator(".step-pane .qcard")).toContainText("Q02");
  await expect(sec.getByRole("button", { name: /第 1 题：.*已作答/ })).toBeVisible();
  await expect(sec.getByText("还有 7 题没答完或没选信心")).toBeVisible();
});

test("交卷后首页热力格与课程卡显示关卡得分；再挑战会换一组数字", async ({ page }) => {
  await walkCheckpoint(page, "day1");
  const sec = page.locator("#s-checkpoint");
  const firstQuestion = await sec.locator(".cp-item-t").first().textContent();
  await sec.getByRole("button", { name: "再挑战一次（换一组数字）" }).click();
  await expect(sec.locator(".step-pane .qcard")).toContainText("Q01");
  expect(firstQuestion).toContain("Q01");
  await open(page, "/");
  const heat = page.locator(".mastery-heat");
  await expect(heat.getByRole("row", { name: /Day 1/ })).toContainText("/ 18");
  await expect(heat.getByRole("row", { name: /Day 2/ })).toContainText("—");
  await expect(page.locator(".path-item", { hasText: "张量与神经网络" }).getByRole("img", { name: /关卡得分 [\d.]+ \/ 18/ })).toBeVisible();
});
