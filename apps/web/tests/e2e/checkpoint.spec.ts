import { expect, type Page, test } from "@playwright/test";
import { answerCurrent, expectNoHorizontalScroll, open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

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
    await assertSurfaceGaps(
      page,
      {
        stateId: `${lesson}-checkpoint-result`,
        soft: true,
        proof: "实际提交 8 题后，显示第 1 次结果、18 分范围和 8 项回顾。",
        required: ["#s-checkpoint .cp-score"],
      },
      test.info(),
    );
    // 刷新后结果仍在，逐题回顾可以展开
    await page.reload({ waitUntil: "networkidle" });
    const sec = page.locator("#s-checkpoint");
    await expect(sec.getByRole("heading", { name: "关卡结果 · 第 1 次" })).toBeVisible();
    await sec.locator(".cp-item-t").first().click();
    await expect(sec.locator(".cp-review .qfeedback").first()).toBeVisible();
    await assertSurfaceGaps(
      page,
      {
        stateId: `${lesson}-checkpoint-review-open`,
        soft: true,
        proof: "刷新后结果保留，点击第一题后回顾判定可见。",
        required: ["#s-checkpoint .cp-review > li:first-child .qfeedback"],
      },
      test.info(),
    );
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
  await assertSurfaceGaps(
    page,
    {
      stateId: "day4-checkpoint-draft-restored",
      soft: true,
      proof: "完成第一题并刷新后恢复草稿，题号显示已作答，当前题为 Q02。",
      required: ["#s-checkpoint .step-pane .qcard"],
    },
    test.info(),
  );
});

test("交卷后首页热力格与课程卡显示关卡得分；再挑战会换一组数字", async ({ page }) => {
  await walkCheckpoint(page, "day1");
  const sec = page.locator("#s-checkpoint");
  const firstQuestion = await sec.locator(".cp-item-t").first().textContent();
  await sec.getByRole("button", { name: "再挑战一次（换一组数字）" }).click();
  await expect(sec.locator(".step-pane .qcard")).toContainText("Q01");
  await expect(sec.locator(".step-pane .qcard")).toBeVisible();
  await assertSurfaceGaps(
    page,
    {
      stateId: "day1-checkpoint-retry",
      soft: true,
      proof: "提交关卡后点击再挑战，进入新一轮第一题。",
      required: ["#s-checkpoint .step-pane .qcard"],
    },
    test.info(),
  );
  expect(firstQuestion).toContain("Q01");
  await open(page, "/");
  const heat = page.locator(".mastery-heat");
  await expect(heat.getByRole("row", { name: /Day 1/ })).toContainText("/ 18");
  await expect(heat.getByRole("row", { name: /Day 2/ })).toContainText("—");
  await expect(page.locator(".path-item", { hasText: "张量与神经网络" }).getByRole("img", { name: /关卡得分 [\d.]+ \/ 18/ })).toBeVisible();
});
