import { expect, test } from "@playwright/test";
import { open } from "./helpers";

test("题卡：未选信心不能核对；只有第一次作答计分，再答一次标为不计分", async ({ page }) => {
  await open(page, "/learn/day4");
  const card = page.locator(".qcard", { hasText: "路由恰好均匀" });
  await card.scrollIntoViewIfNeeded();
  await card.getByRole("radio").first().click();
  await expect(card.getByRole("button", { name: "核对答案" })).toBeDisabled();
  await expect(card).toContainText("再选信心");
  await card.getByRole("radio", { name: "不确定" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status")).toContainText("回答正确");
  await expect(card.getByRole("status")).toContainText("侥幸");
  await expect(card.locator(".qmeta")).toContainText("本题得分 100%");
  await expect(card.locator(".qmeta")).toContainText("下次复习：3 天后");
  await card.getByRole("button", { name: "再答一次" }).click();
  await expect(card).toContainText("第 2 次作答 · 不计分");
  await card.getByRole("radio").nth(2).click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status")).toContainText("回答不对");
  await expect(card.locator(".myth-card")).toContainText("负载统计 f 按 token 数 N 归一化");
  await expect(card.locator(".qmeta")).toContainText("第 2 次作答，不计分");
});

test("题卡键盘操作：数字键选项、Enter 核对、H 展开提示，焦点移到判定", async ({ page }) => {
  await open(page, "/learn/day3");
  const card = page.locator(".qcard").first();
  await card.locator("legend").focus();
  await page.keyboard.press("h");
  await expect(card.getByLabel("提示")).toContainText("HINT 1");
  await page.keyboard.press("2");
  await expect(card.getByRole("radio").nth(1)).toBeChecked();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.locator("legend").focus();
  await page.keyboard.press("Enter");
  await expect(card.locator(".qfeedback-h")).toBeFocused();
  await expect(card.locator(".qfeedback-h")).toContainText("回答正确");
  await expect(card.locator(".qmeta")).toContainText("本题得分 70%");
});

test("误区卡链接回到对应课程小节", async ({ page }) => {
  await open(page, "/learn/day3");
  const card = page.locator(".qcard", { hasText: "SHAPE" });
  await card.getByLabel("形状").fill("(2, 5, 4, 4)");
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.locator(".myth-card")).toContainText("拆成多头后不需要转置");
  await card.getByRole("link", { name: /回到 DAY 3/ }).click();
  await expect(page).toHaveURL(/\/learn\/day3#s-shapes$/);
});

test("可换数字的题：换一组数字后题面与答案一起变化；无法解析的输入只提示不判分", async ({ page }) => {
  await open(page, "/learn/day6");
  const card = page.locator(".qcard", { hasText: "COMPUTE" });
  await card.getByLabel("总参数").fill("约八百万");
  await card.getByLabel("有效层数").fill("7");
  await card.getByRole("radio", { name: "猜的" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("alert")).toContainText("总参数：“约八百万”不是一个数");
  await card.getByLabel("总参数").fill("8,396,034");
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status")).toContainText("回答正确");
  const before = await card.locator("legend").textContent();
  await card.getByRole("button", { name: "换一组数字再做" }).click();
  await expect(card.locator("legend")).not.toHaveText(before ?? "");
  await expect(card.getByLabel("总参数")).toHaveValue("");
  await expect(card).toContainText("第 2 次作答 · 不计分");
});

test("v1 学习记录升级到 v2：旧答案显示为不计分，原始数据先备份", async ({ page }) => {
  await page.goto("/");
  const v1 = {
    version: 1,
    updatedAt: "2026-11-28T10:00:00.000Z",
    reading: {},
    mastery: {},
    diagnostic: { answers: { matdim: 1 }, hints: {} },
  };
  await page.evaluate((d) => localStorage.setItem("looplab:progress", JSON.stringify(d)), v1);
  await page.reload({ waitUntil: "networkidle" });
  // 旧版本只记了矩阵维度这一题：它现在是“形状与广播”主题的追问题，仍出现在序列里
  await page.getByRole("button", { name: /第 2 题（追问）/ }).click();
  const q = page.locator(".qcard").filter({ hasText: "Q02" });
  await expect(q.getByRole("status")).toContainText("回答不对");
  await expect(q.locator(".qmeta")).toContainText("旧版本记录的作答，不计分");
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem("looplab:progress:backup") ?? "{}").version)).toBe(1);
});

test("展开提示与判定后，题卡里的正文行长仍不超过 75ch", async ({ page }) => {
  await open(page, "/learn/day3");
  const card = page.locator(".qcard", { hasText: "SHAPE" });
  await card.getByRole("button", { name: /看第 1 级提示/ }).click();
  await card.getByLabel("形状").fill("(2, 5, 4, 4)");
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.locator(".myth-card")).toBeVisible();
  const over = await card.evaluate((root) => {
    const out: string[] = [];
    for (const p of root.querySelectorAll("p, li")) {
      const cs = getComputedStyle(p);
      const probe = document.createElement("span");
      probe.style.cssText = "position:absolute;visibility:hidden;display:block;width:75ch;font:inherit";
      p.appendChild(probe);
      const limit = probe.getBoundingClientRect().width;
      probe.remove();
      const w = p.getBoundingClientRect().width - Number.parseFloat(cs.paddingLeft) - Number.parseFloat(cs.paddingRight);
      if (w > limit + 1) out.push((p.textContent ?? "").slice(0, 20));
    }
    return out;
  });
  expect(over).toEqual([]);
});

test("分步推导：先选信心，再逐步核对；选错当步给出说明并停留，按第一次就选对的步数计分", async ({ page }) => {
  await open(page, "/learn/day2");
  const card = page.locator(".qcard", { hasText: "DERIVE" });
  await card.locator(".step").first().getByRole("radio").first().click();
  await expect(card.getByRole("button", { name: "核对第 1 步" })).toBeDisabled();
  await card.getByRole("radio", { name: "不确定" }).click();
  await card.getByRole("button", { name: "核对第 1 步" }).click();
  await expect(card.locator(".step-note")).toContainText("这一步不对");
  await expect(card.locator(".step")).toHaveCount(1);
  await card.locator(".step").first().getByRole("radio").nth(1).click();
  await card.getByRole("button", { name: "核对第 1 步" }).click();
  await expect(card.locator(".step")).toHaveCount(2);
  await card.locator(".step").nth(1).getByRole("radio").first().click();
  await card.getByRole("button", { name: "核对第 2 步" }).click();
  await card.locator(".step").nth(2).getByRole("radio").nth(2).click();
  await card.getByRole("button", { name: "核对第 3 步" }).click();
  await expect(card.getByRole("status").first()).toContainText("部分正确");
  await expect(card.locator(".qmeta")).toContainText("本题得分 67%");
  await expect(card.locator(".myth-card")).toContainText("logits 就是概率");
});

test("预测–实验–解释：锁定预测后才能做实验，到达目标后才能选解释", async ({ page }) => {
  await open(page, "/learn/day3");
  const card = page.locator(".qcard", { hasText: "PREDICT · RUN" });
  const pos = card.locator(".xp").getByRole("group").getByRole("button", { name: "4", exact: true });
  await expect(pos).toBeDisabled();
  await card.getByLabel("会改变的行数").fill("3");
  await card.getByRole("button", { name: "锁定预测" }).click();
  await expect(card.getByLabel("会改变的行数")).toHaveAttribute("readonly", "");
  await expect(card.locator(".pee-part").last().getByRole("radio").first()).toBeDisabled();
  await pos.click();
  await expect(card.locator(".xp-read")).toContainText("3 / 6");
  await expect(card.getByText("已到达目标")).toBeVisible();
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /只有第 4 行及之后/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("回答正确");
});

test("排序：上移后焦点留在同一张卡片上并播报新位置；估算差 5 倍得一半分", async ({ page }) => {
  await open(page, "/learn/day1");
  const card = page.locator(".qcard", { hasText: "ORDER" });
  const second = await card.locator(".order-card").nth(1).getAttribute("data-card");
  await card.locator(".order-card").nth(1).getByRole("button", { name: /上移/ }).click();
  await expect(card.locator(".order-card").first()).toHaveAttribute("data-card", second!);
  await expect(card.locator(".order-card").first().getByRole("button", { name: /下移/ })).toBeFocused();
  await expect(card.getByRole("status")).toContainText("已移到第 1 位");

  await open(page, "/learn/prep");
  const est = page.locator(".qcard", { hasText: "ESTIMATE" });
  await est.getByLabel("估算值").fill("1e10");
  await est.getByRole("radio", { name: "不确定" }).click();
  await est.getByRole("button", { name: "核对答案" }).click();
  await expect(est.getByRole("status")).toContainText("部分正确");
  await expect(est.getByRole("status")).toContainText("偏大约 4.7 倍");
  await expect(est.locator(".qmeta")).toContainText("本题得分 50%");
});

test("MoE 负载实验：均匀时损失为 1，全部路由到专家 1 时等于 E × p；预测与解释都对才算全对", async ({ page }) => {
  await open(page, "/learn/day4");
  const card = page.locator(".qcard", { hasText: "全部路由到专家 1" });
  await card.getByLabel("全部路由到专家 1 时的损失").fill("2.8");
  await card.getByRole("button", { name: "锁定预测" }).click();
  await expect(card.locator(".xp-read")).toContainText("1.00");
  await card.locator(".xp").getByRole("button", { name: "8", exact: true }).click();
  await expect(card.locator(".xp-read")).toContainText("2.80");
  await expect(card.locator(".xp-wide li").first()).toContainText("E1 · 8 个");
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /全部槽位都给了专家 1/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("回答正确");
});

test("门控实验：预测成“直接迭代”会命中误区；实验显示每轮倍数 1 + β(a − 1)", async ({ page }) => {
  await open(page, "/learn/day5");
  const card = page.locator(".qcard", { hasText: "R(s) = 2s" });
  await card.getByLabel("3 轮后的状态 S₃").fill("8");
  await card.getByRole("button", { name: "锁定预测" }).click();
  const xp = card.locator(".xp");
  await xp.getByRole("button", { name: "β = 0.5" }).click();
  await xp.getByRole("button", { name: "T = 3" }).click();
  await expect(card.locator(".xp-read")).toContainText("执行了 3 次");
  await expect(card.locator(".xp-read")).toContainText("3.38");
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /每一轮都在旧状态和候选之间插值/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("部分正确");
  await expect(card.locator(".myth-card")).toContainText("门控只在最后作用一次");
  await expect(card.locator(".qmeta")).toContainText("本题得分 50%");
});
