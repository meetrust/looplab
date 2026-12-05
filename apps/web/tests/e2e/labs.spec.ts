import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";
import { open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

test.describe("交互参数确实改变计算", () => {
  test("Attention：修改未来 token 只改变最后一行；去掉掩码后全部改变", async ({ page }) => {
    await open(page, "/lab/attention");
    const kv = page.locator(".kv").first();
    await expect(kv).toContainText("严格为 0");
    await page.getByRole("switch", { name: /修改未来 token/ }).click();
    await expect(kv).toContainText(/修改 t3 后变化的输出行\s*t3$/);
    await expect(page.locator(".cell.changed")).toHaveCount(2);
    await page.getByRole("switch", { name: /因果掩码 M/ }).click();
    await expect(kv).toContainText("t0、t1、t2、t3");
    await assertSurfaceGaps(
      page,
      {
        stateId: "attention-mask-off",
        soft: true,
        proof: "掩码开关关闭后，实验结果显示 t0、t1、t2、t3 均改变。",
        required: [".lab-out > .note"],
      },
      test.info(),
    );
  });

  test("Attention：编辑 X 后评分矩阵立即重算", async ({ page }) => {
    await open(page, "/lab/attention");
    const scoreCell = page.locator(".mat-block", { hasText: "S = Q Kᵀ" }).locator(".cell").first();
    const before = await scoreCell.textContent();
    await page.getByRole("textbox", { name: "X t0 c1" }).fill("3");
    await expect(scoreCell).not.toHaveText(before ?? "");
  });

  test("MoE：k > E 报错，Top-1 renorm 给出梯度警告", async ({ page }) => {
    await open(page, "/lab/moe");
    const k = page.getByRole("textbox", { name: "激活专家数 k（可故意设为大于 E）" });
    await k.fill("5");
    await expect(page.getByRole("alert")).toContainText("k = 5 大于专家总数 E = 4");
    await assertSurfaceGaps(
      page,
      { stateId: "moe-topk-error", soft: true, proof: "输入 k=5 后，提示专家总数 E=4。", required: ['.lab-out > [role="alert"]'] },
      test.info(),
    );
    await k.fill("1");
    await expect(page.locator(".note.warn").first()).toContainText("router");
    await expect(page.locator(".kv")).toContainText("专家前向次数（稀疏）");
    await assertSurfaceGaps(
      page,
      {
        stateId: "moe-top1-warning",
        soft: true,
        proof: "输入 k=1 后，router 警告与稀疏前向结果可见。",
        required: [".lab-out > .note.warn"],
      },
      test.info(),
    );
  });

  test("Softmax：极端输入下稳定实现仍为有限值", async ({ page }) => {
    await open(page, "/lab/softmax");
    await page.getByRole("button", { name: /极端输入/ }).click();
    await expect(page.locator(".note.warn")).toContainText("朴素实现已经溢出");
    await expect(page.locator(".kv")).not.toContainText("NaN");
    await assertSurfaceGaps(
      page,
      {
        stateId: "softmax-extreme-input",
        soft: true,
        proof: "加载极端输入，朴素实现溢出警告出现，稳定计算结果没有 NaN。",
        required: [".lab-out > .note.warn"],
      },
      test.info(),
    );
  });

  test("Architecture Builder：默认 8,396,034；T = 4 只多两组门控", async ({ page }) => {
    await open(page, "/lab/architecture");
    const kv = page.locator(".kv").first();
    await expect(kv).toContainText("8,396,034");
    await page.getByRole("textbox", { name: "循环轮数 T" }).fill("4");
    await expect(kv).toContainText("8,397,060");
    await page.getByRole("textbox", { name: "注意力头数 h" }).fill("3");
    await expect(page.getByRole("alert").first()).toContainText("整除");
    await assertSurfaceGaps(
      page,
      {
        stateId: "architecture-invalid-heads",
        soft: true,
        proof: "输入 h=3 后，界面显示头数整除校验错误。",
        required: ['.lab-out > [role="alert"]'],
      },
      test.info(),
    );
  });

  test("Loop：β = 0 时状态保持 S₀，β = 1 时等于直接迭代", async ({ page }) => {
    await open(page, "/lab/loop");
    await page.getByRole("tab", { name: "固定 β" }).click();
    await page.getByRole("button", { name: "边界 β = 0" }).click();
    const rows = page.locator(".tbl tbody tr");
    await expect(rows.last().locator("td").last()).toHaveText("(0.5, −0.4)");
    await expect(page.getByText("核心的候选被完全忽略")).toBeVisible();
    await assertSurfaceGaps(
      page,
      {
        stateId: "loop-beta-zero",
        soft: true,
        proof: "固定 β=0 后，最后一轮结果保持初始状态，且显示边界说明。",
        required: [".lab-out > .note"],
      },
      test.info(),
    );
  });

  test("Tensor：内维不匹配给出带形状的错误", async ({ page }) => {
    await open(page, "/lab/tensor");
    await page.getByRole("button", { name: "预设：内维不匹配" }).click();
    await expect(page.getByRole("alert")).toContainText("(2, 3)");
    await assertSurfaceGaps(
      page,
      {
        stateId: "tensor-matmul-error",
        soft: true,
        proof: "载入内维不匹配预设，(2, 3) 形状错误可见。",
        required: ['.lab-out > [role="alert"]'],
      },
      test.info(),
    );
    await page.getByRole("button", { name: /\(3, 1\) \+ \(1, 4\)/ }).click();
    await expect(page.locator(".note").first()).toContainText("广播为 (3, 4)");
    await assertSurfaceGaps(
      page,
      { stateId: "tensor-broadcast", soft: true, proof: "点击广播加法预设，结果显示广播为 (3, 4)。", required: [".lab-out > .note"] },
      test.info(),
    );
  });

  test("Gradient：解析梯度与中心差分一致，学习率过大时警告", async ({ page }) => {
    await open(page, "/lab/gradient");
    await expect(page.locator(".kv")).toContainText("−4.35");
    await page.getByRole("textbox", { name: "学习率 η" }).fill("0.9");
    await expect(page.getByText("学习率过大")).toBeVisible();
    await assertSurfaceGaps(
      page,
      {
        stateId: "gradient-large-learning-rate",
        soft: true,
        proof: "学习率改为 0.9 后，过大警告可见。",
        required: [".lab-out > .note.warn"],
      },
      test.info(),
    );
  });
});

test.describe("Ablation Workbench 数据导入", () => {
  test("空状态 → 载入真实 smoke 结果 → 汇总表 8 组", async ({ page }) => {
    await open(page, "/lab/ablation");
    await expect(page.getByRole("status").filter({ hasText: "还没有导入实验数据" })).toBeVisible();
    await assertSurfaceGaps(
      page,
      { stateId: "ablation-empty", soft: true, proof: "页面显示还没有导入实验数据。", required: ['[role="status"].empty'] },
      test.info(),
    );
    await page.getByRole("button", { name: /载入仓库内置/ }).click();
    await expect(page.getByText("真实运行，但规模很小")).toBeVisible();
    await expect(page.getByText("历史预算口径（legacy）")).toBeVisible();
    await expect(page.getByRole("columnheader", { name: "监督位置" })).toBeVisible();
    await expect(page.locator("table", { hasText: "执行参数 / token" }).locator("tbody tr")).toHaveCount(8);
    await assertSurfaceGaps(
      page,
      { stateId: "ablation-real-result", soft: true, proof: "载入仓库内置真实数据，来源说明及 8 行汇总可见。", required: [".lab .note"] },
      test.info(),
    );
  });

  test("非法 JSON 与缺字段给出逐条错误；合成数据醒目标注", async ({ page }) => {
    await open(page, "/lab/ablation");
    const box = page.getByLabel("或粘贴 JSON 文本");
    await box.fill("{oops");
    await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
    await expect(page.getByRole("alert")).toContainText("不是合法的 JSON");
    await assertSurfaceGaps(
      page,
      { stateId: "ablation-invalid-json", soft: true, proof: "粘贴非法 JSON，页面显示解析失败。", required: ['[role="alert"].err'] },
      test.info(),
    );
    const real = JSON.parse(readFileSync(resolve(import.meta.dirname, "../../src/content/data/ablation-vartrack-params.json"), "utf8"));
    await box.fill(JSON.stringify({ ...real, runs: [] }));
    await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
    await expect(page.getByRole("alert")).toContainText("runs");
    await assertSurfaceGaps(
      page,
      {
        stateId: "ablation-no-runs",
        soft: true,
        proof: "粘贴其余字段有效、但 runs 为空的 JSON，显示必需运行记录的错误。",
        required: ['[role="alert"].err'],
      },
      test.info(),
    );
    await box.fill(JSON.stringify({ ...real, synthetic: true, runs: real.runs.slice(0, 2) }));
    await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
    await expect(page.getByText("合成演示数据", { exact: true })).toBeVisible();
    await assertSurfaceGaps(
      page,
      {
        stateId: "ablation-synthetic-result",
        soft: true,
        proof: "成功导入 synthetic 为 true 的数据，合成演示数据提示可见。",
        required: [".lab .note"],
      },
      test.info(),
    );
    await page.getByRole("button", { name: "清空已导入数据" }).click();
    await expect(page.getByRole("status").filter({ hasText: "还没有导入实验数据" })).toBeVisible();
    await expect(page.getByText("合成演示数据", { exact: true })).toHaveCount(0);
    await assertSurfaceGaps(
      page,
      {
        stateId: "ablation-result-cleared",
        soft: true,
        proof: "清空已成功导入的数据后，合成结果移除，页面恢复空状态。",
        required: ['[role="status"].empty'],
      },
      test.info(),
    );
  });
});
