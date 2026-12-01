import { expect, test } from "@playwright/test";
import { answerCurrent, expectPrevNextAlike, open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

/** 一份 v2 学习记录：两道题今天到期（一道是有把握却答错的误区），一道明天到期 */
function seededProgress() {
  const day = 86_400_000;
  const yesterday = new Date(Date.now() - day).toISOString();
  const tomorrow = new Date(Date.now() + day).toISOString();
  const attempt = (answer: unknown, correct: boolean, tags: string[]) => ({
    at: yesterday,
    seed: 0,
    answer,
    correct,
    confidence: "sure",
    hints: 0,
    scored: true,
    score: correct ? 1 : 0,
    tags,
  });
  return {
    version: 2,
    updatedAt: yesterday,
    last: { lesson: "day4" },
    reading: {},
    mastery: {},
    items: {
      "d4-p1": { hints: 0, seed: 0, attempts: [attempt({ kind: "choice", choice: 3 }, false, ["moe-dispatch-count"])] },
      "d3-shape-scores": { hints: 0, seed: 0, attempts: [attempt({ kind: "shape", value: "(2, 4, 5, 5)" }, true, [])] },
      "d1-p1": { hints: 0, seed: 0, attempts: [attempt({ kind: "choice", choice: 1 }, true, [])] },
    },
    review: {
      "d4-p1": { box: 1, due: yesterday, flagged: true, tags: ["moe-dispatch-count"] },
      "d3-shape-scores": { box: 2, due: yesterday, flagged: false, tags: [] },
      "d1-p1": { box: 3, due: tomorrow, flagged: false, tags: [] },
    },
    assessment: { scores: {}, rebuilt: {}, checklist: {} },
    labs: {},
    checkpoints: {},
  };
}

test("首页提醒今天要复习的题；复习页先出误区，每题换新变式，答完排好下一次时间", async ({ page }) => {
  await page.goto("/");
  await page.evaluate((d) => localStorage.setItem("looplab:progress", JSON.stringify(d)), seededProgress());
  await page.reload({ waitUntil: "networkidle" });
  const cue = page.locator(".review-cue");
  await expect(cue).toContainText("今天要复习 2 题，其中 1 题是有把握却答错的误区");
  await assertSurfaceGaps(
    page,
    { stateId: "home-review-due-reminder", soft: true, proof: "首页显示 2 道到期题及 1 道误区提醒。", required: [".review-cue"] },
    test.info(),
  );
  await cue.getByRole("link", { name: "开始复习" }).click();
  await expect(page).toHaveURL(/\/review$/);
  await expect(page.locator(".review-stats")).toContainText("今天到期");
  await expect(page.locator(".diag-rail li")).toHaveCount(2);
  // 上一题与下一题外观一致（只在可用与否时不同）；助手走完后回到第一题
  await expectPrevNextAlike(page, page.locator(".diag-main"));

  const pane = page.locator(".step-pane");
  await expect(pane).toContainText("误区 · 优先");
  await expect(pane.locator(".qcard")).toContainText("R01 · 稀疏分发");
  await expect(pane.locator(".qcard")).toContainText("第 2 次作答 · 不计分");
  await assertSurfaceGaps(
    page,
    {
      stateId: "review-due-myth-first",
      soft: true,
      proof: "点击首页开始复习，实际首题是误区优先的稀疏分发变式。",
      required: [".step-pane .qcard"],
    },
    test.info(),
  );
  await pane.getByRole("radio", { name: "10", exact: true }).click();
  await pane.getByRole("radio", { name: "有把握" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await expect(pane.getByRole("status")).toContainText("回答正确");
  await expect(pane.locator(".qmeta")).toContainText("下次复习：3 天后");
  await assertSurfaceGaps(
    page,
    { stateId: "review-graded", soft: true, proof: "优先复习误区题后显示回答正确与下次复习日期。", required: [".step-pane .qfeedback"] },
    test.info(),
  );

  await page.getByRole("button", { name: "下一题" }).click();
  // 形状题换了一组数字：题面不再是正文里的 (2, 5, 256) 配 h = 4。
  // 只看三元组不够：h = 8、d_h = 32 的变式同样是 (2, 5, 256)，复习的种子是随机的，偶尔会抽到
  await expect(pane.locator("legend")).not.toContainText(/\(2, 5, 256\)[^？]*h = 4(?!\d)/);
  await pane.getByRole("textbox", { name: "形状" }).fill("(1, 1)");
  await pane.getByRole("radio", { name: "猜的" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await expect(pane.locator(".qmeta")).toContainText("下次复习：明天");
  await expect(page.locator(".diag-side")).toContainText("/ 2 题已复习 · 答对 1 题");
  await expect(pane.getByRole("status")).toContainText("回答不对");
  await assertSurfaceGaps(
    page,
    { stateId: "review-graded-wrong", soft: true, proof: "第二题答错后，判定可见并安排明天复习。", required: [".step-pane .qfeedback"] },
    test.info(),
  );

  // 今天的清单做完以后：没有到期的题，提示下一次复习的日子
  await page.reload({ waitUntil: "networkidle" });
  await expect(page.locator(".empty")).toContainText("今天没有到期的题。");
  await expect(page.locator(".empty")).toContainText("下一次复习是明天，共 2 题");
  await assertSurfaceGaps(
    page,
    { stateId: "review-none-due", soft: true, proof: "答完两题并刷新后，无到期题并提示明天复习。", required: [".empty"] },
    test.info(),
  );
  await open(page, "/");
  await expect(page.locator(".review-cue")).toContainText("今天没有到期的复习，下一次是明天（2 题）");
  await assertSurfaceGaps(
    page,
    { stateId: "home-review-reminder", soft: true, proof: "今天的清单完成之后，首页提示明天有 2 题。", required: [".review-cue"] },
    test.info(),
  );
});

test("没有作答记录时复习页给出空状态，首页不显示复习提醒", async ({ page }) => {
  await open(page, "/review");
  await expect(page.locator(".empty")).toContainText("还没有需要复习的题。");
  await assertSurfaceGaps(
    page,
    { stateId: "review-no-records", soft: true, proof: "无作答记录时显示还没有需要复习的题。", required: [".empty"] },
    test.info(),
  );
  await open(page, "/");
  await expect(page.locator(".review-cue")).toHaveCount(0);
});

test("期末测验 16 题走通；评估页总分 = 期末测验折算 + 自评折算，与测验结果一致", async ({ page }) => {
  await open(page, "/assessment");
  const sec = page.locator("#as-exam-h").locator("xpath=ancestor::section[1]");
  await sec.getByRole("button", { name: "开始期末测验" }).click();
  await expect(sec.locator(".diag-rail li")).toHaveCount(16);
  for (let i = 0; i < 16; i++) {
    const card = sec.locator(".step-pane .qcard");
    await expect(card).toContainText(`Q${String(i + 1).padStart(2, "0")}`);
    await answerCurrent(card);
    if (i < 15) await sec.getByRole("button", { name: "下一题" }).click();
  }
  await sec.getByRole("button", { name: "交卷并查看结果" }).click();
  await expect(sec.getByRole("heading", { name: "期末测验结果 · 第 1 次" })).toBeVisible();
  const score = await sec.locator(".cp-score .diag-score .sr-only").textContent();
  const points = Number(score);
  await expect(sec.locator(".cp-score")).toContainText("/ 56 分");
  const scaled = String(Math.round((points / 56) * 30 * 10) / 10);
  await expect(sec.locator(".cp-scaled")).toHaveText(`折算为评估页的 ${scaled} / 30 分`);
  await expect(sec.locator(".cp-levels tbody tr")).toHaveCount(8);
  await assertSurfaceGaps(
    page,
    {
      stateId: "assessment-final-result",
      soft: true,
      proof: "提交 16 题后显示第 1 次期末测验结果、56 分范围、折算与 8 行分项。",
      required: [".cp-score"],
    },
    test.info(),
  );

  // 自评拉到 40 / 100（第一项满分 20 + 第二项 20）：总分 = 期末测验折算 + 40 × 0.7
  const status = page.locator(".badge-self").locator("xpath=ancestor::div[contains(@class,'card')][1]");
  await expect(status).toContainText(`期末测验 ${scaled} / 30 · 自评 0 / 100 折算 0 / 70`);
  await expect(status.locator(".score-big")).toContainText(scaled);
  const sliders = page.getByRole("slider");
  for (const i of [0, 1]) {
    await sliders.nth(i).focus();
    await page.keyboard.press("End");
  }
  const self = Number((await status.locator(".as-split").textContent())!.match(/自评 (\d+) \/ 100/)![1]);
  const total = String(Math.round((Number(scaled) + self * 0.7) * 10) / 10);
  await expect(status.locator(".score-big")).toContainText(total);
});
