import { expect, test } from "@playwright/test";
import { open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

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
  await assertSurfaceGaps(
    page,
    {
      stateId: "home-progress-recovered",
      soft: true,
      proof: "载入损坏记录后，首页显示已重新开始的警告，原数据已备份。",
      required: ['[aria-labelledby="admin-h"] .note.warn'],
    },
    test.info(),
  );
});

test("预备诊断：主题题答错后追问基础题，两题都错判为基础没学过，并持久化", async ({ page }) => {
  await open(page, "/");
  const pane = page.locator(".step-pane");
  await expect(page.locator(".diag-rail li")).toHaveCount(6);
  const q = pane.locator(".qcard");
  await expect(q).toContainText("Q01 · 形状与广播");
  await q.getByRole("button", { name: /看第 1 级提示（本题最高 70%）/ }).click();
  await expect(q.getByLabel("提示")).toContainText("HINT 1");
  await assertSurfaceGaps(
    page,
    { stateId: "diagnostic-first-hint", soft: true, proof: "首道诊断题显示用户点击展开的 HINT 1。", required: [".step-pane .qcard"] },
    test.info(),
  );
  await q.getByRole("radio", { name: "报错" }).click();
  await expect(q.getByRole("button", { name: "核对答案" })).toBeDisabled();
  await q.getByRole("radio", { name: "有把握" }).click();
  await q.getByRole("button", { name: "核对答案" }).click();
  await expect(q.getByRole("status")).toContainText("回答不对");
  await expect(q.locator(".myth-card")).toContainText("形状不同就不能逐元素运算");
  await assertSurfaceGaps(
    page,
    {
      stateId: "diagnostic-wrong-with-myth",
      soft: true,
      proof: "错误作答后，判定以及形状广播误区卡可见。",
      required: [".step-pane .qfeedback, .step-pane .myth-card"],
    },
    test.info(),
  );
  await expect(q.locator(".qmeta")).toContainText("本题得分 0%");
  // 答错后插入一道追问
  await expect(page.locator(".diag-rail li")).toHaveCount(7);
  await expect(page.locator(".diag-topics li").first()).toContainText("待追问");
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(pane.locator(".qcard")).toContainText("Q02 · 追问 · 矩阵维度");
  await assertSurfaceGaps(
    page,
    {
      stateId: "diagnostic-followup-open",
      soft: true,
      proof: "前一题答错后打开补问，题干为 Q02 · 追问 · 矩阵维度。",
      required: [".step-pane .qcard"],
    },
    test.info(),
  );
  await pane.getByRole("radio", { name: "(3, 3)", exact: true }).click();
  await pane.getByRole("radio", { name: "不确定" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await expect(page.locator(".diag-topics li").first()).toContainText("基础没学过");
  await expect(page.getByRole("link", { name: "先复习：预备模块" })).toBeVisible();
  await assertSurfaceGaps(
    page,
    {
      stateId: "diagnostic-followup-wrong",
      soft: true,
      proof: "追问题答错后提示基础没学过，并显示预备模块链接。",
      required: [".step-pane .qfeedback"],
    },
    test.info(),
  );
  await page.reload({ waitUntil: "networkidle" });
  // 重新打开时停在第一道未答的题（Q03），已答的题可从题号回看
  await expect(pane).toContainText("Q03 · 求导与链式法则");
  await expect(page.getByRole("button", { name: "第 1 题：广播，回答不对" })).toBeVisible();
  await page.getByRole("button", { name: /第 2 题（追问）/ }).click();
  await expect(pane.getByRole("status")).toContainText("回答不对");
});

test("预备诊断：主题题答对就不追问，追问题答对判为细节没吃透", async ({ page }) => {
  await open(page, "/");
  const pane = page.locator(".step-pane");
  await pane.getByRole("radio", { name: "(4, 3)", exact: true }).click();
  await pane.getByRole("radio", { name: "有把握" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await expect(page.locator(".diag-rail li")).toHaveCount(6);
  await expect(page.locator(".diag-topics li").first()).toContainText("掌握");
  await expect(pane.getByRole("status")).toContainText("回答正确");
  await assertSurfaceGaps(
    page,
    {
      stateId: "diagnostic-correct-without-followup",
      soft: true,
      proof: "首题答对，判定可见，题数保持 6，主题标为掌握。",
      required: [".step-pane .qfeedback"],
    },
    test.info(),
  );
  await page.getByRole("button", { name: "下一题" }).click();
  await pane.getByRole("radio").first().click();
  await pane.getByRole("radio", { name: "猜的" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(pane.locator(".qcard")).toContainText("追问 · 幂函数求导");
  await pane.getByRole("radio", { name: "6", exact: true }).click();
  await pane.getByRole("radio", { name: "有把握" }).click();
  await pane.getByRole("button", { name: "核对答案" }).click();
  await expect(page.locator(".diag-topics li").nth(1)).toContainText("基础会，细节没吃透");
});

test("预备诊断逐题切换：下一题从右进入，焦点移到新题题干", async ({ page }) => {
  await open(page, "/");
  await page.getByRole("button", { name: "下一题" }).click();
  await expect(page.locator(".step-pane")).toContainText("Q02");
  await expect(page.locator(".step-pane legend")).toBeFocused();
  await page.getByRole("button", { name: "上一题" }).click();
  await expect(page.locator(".step-pane")).toContainText("Q01");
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
