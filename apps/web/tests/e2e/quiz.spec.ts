import { expect, test } from "@playwright/test";
import { open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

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
  await assertSurfaceGaps(
    page,
    { stateId: "day4-question-correct", soft: true, proof: "课内题首次答对，实际显示 100% 与复习日期。", required: [".qcard .qfeedback"] },
    test.info(),
  );
  await card.getByRole("button", { name: "再答一次" }).click();
  await expect(card).toContainText("第 2 次作答 · 不计分");
  await expect(card.locator(".qfeedback")).toHaveCount(0);
  await assertSurfaceGaps(
    page,
    { stateId: "day4-question-retry", soft: true, proof: "点击再答一次后，判定区移除，页面标明第 2 次不计分。" },
    test.info(),
  );
  await card.getByRole("radio").nth(2).click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status")).toContainText("回答不对");
  const misconception = card.locator(".myth-card");
  await expect(misconception).toContainText("辅助负载直接除以处理位置数");
  await expect(misconception).toContainText("概率均值也只用有效位置");
  await expect(misconception).toContainText("实际专家处理量包含 PAD");
  await expect(card.locator(".qmeta")).toContainText("第 2 次作答，不计分");
  await assertSurfaceGaps(
    page,
    {
      stateId: "day4-question-wrong-retry",
      soft: true,
      proof: "再次答错后，显示误区说明及不计分反馈。",
      required: [".qcard .qfeedback", ".qcard .myth-card"],
    },
    test.info(),
  );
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
  await assertSurfaceGaps(
    page,
    { stateId: "day3-question-hint-and-myth", soft: true, proof: "展开形状题提示并答错后，误区卡实际可见。", required: [".myth-card"] },
    test.info(),
  );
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
  await assertSurfaceGaps(
    page,
    { stateId: "prep-estimate-partial", soft: true, proof: "实际提交估算后显示部分正确与 50% 得分。", required: [".qcard .qfeedback"] },
    test.info(),
  );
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

test("广播实验：(4, 1) − (4,) 得到 16 个元素；(2, 4) 不能广播；预测成 4 命中“静默广播”误区", async ({ page }) => {
  await open(page, "/learn/prep");
  const card = page.locator(".qcard", { hasText: "回归模型输出" });
  await card.getByLabel("ŷ − y 的元素个数").fill("4");
  await card.getByRole("button", { name: "锁定预测" }).click();
  const xp = card.locator(".xp");
  await expect(xp.locator(".xp-read")).toContainText("共 4 个元素");
  await xp.getByRole("button", { name: "(2, 4)" }).click();
  await expect(xp.locator(".xp-read")).toContainText("无法广播");
  await expect(xp.getByRole("cell", { name: /✕/ })).toHaveCount(1);
  await xp.getByRole("button", { name: "(4,)" }).click();
  await expect(xp.locator(".xp-read")).toContainText("(4, 4)");
  await expect(xp.locator(".xp-read")).toContainText("16");
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /从最后一维对齐/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("部分正确");
  await expect(card.locator(".myth-card")).toContainText("差一个大小为 1 的维度时");
});

test("梯度累加实验：不清零时 3 次是 36，打开 zero_grad 只剩 12；预测与解释都对得全分", async ({ page }) => {
  await open(page, "/learn/day1");
  const card = page.locator(".qcard", { hasText: "训练循环每一步都重新前向" });
  await card.getByLabel("3 步之后的 w.grad").fill("36");
  await card.getByRole("button", { name: "锁定预测" }).click();
  const xp = card.locator(".xp");
  await xp.getByRole("button", { name: "3", exact: true }).click();
  await expect(xp.locator(".xp-read")).toContainText("w.grad = 36");
  await expect(card.getByText("已到达目标")).toBeVisible();
  // 到达目标后可以继续探索：打开 zero_grad 只剩一次的梯度
  await xp.getByRole("switch").click();
  await expect(xp.locator(".xp-read")).toContainText("w.grad = 12");
  await xp.getByRole("switch").click();
  await expect(xp.locator(".xp-read")).toContainText("w.grad = 36");
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /不清零就一直累加/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("回答正确");
});

test("Loop-MoE 专家实验：每轮相同只用 2 个；轮换 3 轮用 6 个，5 轮封顶在 8 个", async ({ page }) => {
  await open(page, "/learn/day6");
  const card = page.locator(".qcard", { hasText: "Loop-MoE 的共享核心里有一层 MoE" });
  await card.getByLabel("3 轮里用到的不同专家").fill("6");
  await card.getByRole("button", { name: "锁定预测" }).click();
  const xp = card.locator(".xp");
  await xp.getByRole("button", { name: "T = 3" }).click();
  await expect(xp.locator(".xp-read")).toContainText("一共用到 2 个");
  await xp.getByRole("button", { name: "每轮轮换" }).click();
  await expect(xp.locator(".xp-read")).toContainText("一共用到 6 个");
  await expect(xp.getByRole("listitem", { name: "第 2 轮选中 E3、E4" })).toBeVisible();
  await xp.getByRole("button", { name: "T = 5" }).click();
  await expect(xp.locator(".xp-read")).toContainText("一共用到 8 个");
  await xp.getByRole("button", { name: "T = 3" }).click();
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /路由分数取决于每轮的状态/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("回答正确");
});

test("种子实验：标准误减半要 4 倍种子；预测成线性的 8 命中误区", async ({ page }) => {
  await open(page, "/learn/day7");
  const card = page.locator(".qcard", { hasText: "某个消融指标在不同种子之间" });
  await card.getByLabel("需要的种子数").fill("8");
  await card.getByRole("button", { name: "锁定预测" }).click();
  const xp = card.locator(".xp");
  await xp.getByRole("button", { name: "S = 8" }).click();
  await expect(xp.locator(".xp-read")).toContainText("0.028");
  await xp.getByRole("button", { name: "S = 16" }).click();
  await expect(xp.locator(".xp-read")).toContainText("0.020");
  await expect(xp.locator(".xp-read")).toContainText("是 S = 4 时的 0.5");
  await card
    .locator(".pee-part")
    .last()
    .getByRole("radio", { name: /种子数要乘/ })
    .click();
  await card.getByRole("radio", { name: "有把握" }).click();
  await card.getByRole("button", { name: "核对答案" }).click();
  await expect(card.getByRole("status").first()).toContainText("部分正确");
  await expect(card.locator(".myth-card")).toContainText("种子数翻倍，均值的误差就减半");
});

test("输入键盘：答案可能为负的输入框与估算框用文字键盘，其他数值框用数字小键盘", async ({ page }) => {
  await open(page, "/learn/day1");
  // 梯度累加题的答案可能为负（按题目整体设置，不随这一组数字变化）
  const accum = page.locator(".qcard", { hasText: "训练循环每一步都重新前向" }).locator(".pee .num-field input");
  await expect(accum).toHaveAttribute("inputmode", "text");
  await expect(accum).toHaveAttribute("placeholder", "如 -12");
  await open(page, "/learn/prep");
  // 广播题的答案恒为正：数字小键盘；计算量估算要写科学计数：文字键盘
  await expect(page.locator(".qcard", { hasText: "回归模型输出" }).locator(".pee .num-field input")).toHaveAttribute(
    "inputmode",
    "decimal",
  );
  await expect(page.getByLabel("估算值").first()).toHaveAttribute("inputmode", "text");
});
