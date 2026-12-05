import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalScroll, open } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

const errorSurface = '.lab-out > [role="alert"]';
const fixture = JSON.parse(readFileSync(new URL("../../src/content/data/ablation-vartrack-params.json", import.meta.url), "utf8"));

for (const theme of ["night", "day"] as const) {
  test.describe(`实验动态状态 ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
    });

    test("Loop 的固定门控边界与可达错误", async ({ page }) => {
      await open(page, "/lab/loop");
      expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
      await page.getByRole("tab", { name: "固定 β" }).click();
      const stateRows = page.locator(".lab-out .tbl tbody tr");
      await page.getByRole("button", { name: "边界 β = 0" }).click();
      await expect(stateRows.last().locator("td").last()).toHaveText("(0.5, −0.4)");
      await expect(page.getByText("核心的候选被完全忽略")).toBeVisible();
      await assertSurfaceGaps(
        page,
        {
          stateId: "loop-beta-zero",
          soft: true,
          expectedTheme: theme,
          proof: "固定 β=0 保持 S₀ 并展示边界说明。",
          required: [".lab-out > .note"],
        },
        test.info(),
      );
      await page.getByRole("button", { name: "边界 β = 1" }).click();
      await expect(stateRows).toHaveCount(3);
      for (const row of await stateRows.all()) {
        const cells = row.locator("td");
        await expect(cells.nth(3)).toHaveText("1");
        await expect(cells.nth(4)).toHaveText((await cells.nth(2).textContent())!.trim());
      }
      await expect(page.getByText("等于把核心直接迭代")).toBeVisible();
      await assertSurfaceGaps(
        page,
        {
          stateId: "loop-beta-one",
          soft: true,
          proof: "三轮 β=1 且每轮结果等于候选值，直接迭代说明可见。",
          required: [".lab-out > .note"],
        },
        test.info(),
      );

      const rounds = page.getByRole("textbox", { name: "循环轮数 T" });
      await rounds.fill("0");
      await expect(page.getByRole("alert")).toContainText("循环轮数 T 必须是正整数");
      await assertSurfaceGaps(
        page,
        {
          stateId: "loop-nonpositive-rounds",
          soft: true,
          proof: "从允许直接输入的轮数字段输入 0，触发正整数校验。",
          required: [errorSurface],
        },
        test.info(),
      );
      await rounds.fill("3");
      await page.getByRole("tab", { name: "独立逐轮门控" }).click();
      await rounds.fill("9");
      await expect(page.getByRole("alert")).toContainText(/可训练门控需要每轮一组参数：T = 9，只提供了 8 组/);
      await assertSurfaceGaps(
        page,
        {
          stateId: "loop-missing-learned-gates",
          soft: true,
          proof: "从轮数字段输入 9，学习门控缺少第 9 组参数，显示实际错误。",
          required: [errorSurface],
        },
        test.info(),
      );
    });

    test("数值输入可达的 ErrorBox 分支", async ({ page }) => {
      const cases = [
        { lab: "gradient", field: "学习率 η", value: "-0.1", state: "negative-rate", error: "学习率 η 不能为负" },
        { lab: "softmax", field: "温度 τ", value: "0", state: "zero-temperature", error: "温度 τ 必须是正的有限数" },
        { lab: "softmax", field: "正确标签 y", value: "-1", state: "negative-label", error: "正确标签 y = -1 超出范围" },
        { lab: "moe", field: "激活专家数 k（可故意设为大于 E）", value: "0", state: "zero-topk", error: "k 必须是正整数" },
      ];
      for (const { lab, field, value, state, error } of cases) {
        await open(page, `/lab/${lab}`);
        expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
        await page.getByRole("textbox", { name: field }).fill(value);
        await expect(page.getByRole("alert")).toContainText(error);
        await assertSurfaceGaps(
          page,
          { stateId: `${lab}-${state}`, soft: true, proof: `${field} = ${value} 后可见 ErrorBox：${error}。`, required: [errorSurface] },
          test.info(),
        );
      }

      await open(page, "/lab/attention");
      await page.getByRole("textbox", { name: "W_Q r1 c1" }).fill("2");
      await page.getByRole("textbox", { name: "X t0 c1" }).fill("1e308");
      await expect(page.getByRole("alert")).toContainText("Q[1, 1] 不是有限数值");
      await assertSurfaceGaps(
        page,
        {
          stateId: "attention-projection-overflow",
          soft: true,
          expectedTheme: theme,
          proof: "用矩阵编辑器输入可解析的极端数值，使投影乘积溢出并显示实际 ErrorBox。",
          required: [errorSurface],
        },
        test.info(),
      );

      await open(page, "/lab/tensor");
      await page.getByRole("tab", { name: "广播加法 A + B" }).click();
      await expect(page.getByRole("alert")).toContainText("无法广播");
      await assertSurfaceGaps(
        page,
        {
          stateId: "tensor-broadcast-shape-error",
          soft: true,
          expectedTheme: theme,
          proof: "用默认不兼容的张量形状切换到广播加法，实际显示广播形状错误。",
          required: [errorSurface],
        },
        test.info(),
      );
    });

    for (const narrow of [false, true]) {
      test(`模型工作台嵌入校验、告警、导入结果与清空${narrow ? " · 320px" : ""}`, async ({ page, isMobile }) => {
        test.skip(narrow && !isMobile, "320px 追加到移动项目，桌面项目保留 1440px");
        if (narrow) await page.setViewportSize({ width: 320, height: 844 });
        await open(page, "/workbench");
        expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
        await expect(page.getByRole("heading", { name: "模型工作台", level: 1 })).toBeVisible();
        const architecture = page.locator('section[aria-labelledby="wb-budget-h"]');
        const ablation = page.locator('section[aria-labelledby="wb-abl-h"]');
        const rounds = architecture.getByRole("textbox", { name: "循环轮数 T" });
        await rounds.fill("1");
        await expect(architecture.locator(".note.warn")).toContainText("并没有循环");
        await expect(architecture.locator(".lab .tbl table")).toBeVisible();
        await assertSurfaceGaps(
          page,
          {
            stateId: "workbench-architecture-warning-with-results",
            soft: true,
            proof: "工作台内 T=1 告警可见，同时仍有参数分解结果。",
            required: ['section[aria-labelledby="wb-budget-h"] .lab-out > .note.warn'],
          },
          test.info(),
        );
        await architecture.getByRole("textbox", { name: "注意力头数 h" }).fill("3");
        await expect(architecture.getByRole("alert")).toContainText("不能被头数 3 整除");
        await assertSurfaceGaps(
          page,
          {
            stateId: "workbench-architecture-error",
            soft: true,
            proof: "工作台内输入 h=3，显示整除错误。",
            required: ['section[aria-labelledby="wb-budget-h"] .lab-out > [role="alert"]'],
          },
          test.info(),
        );
        await architecture.getByRole("button", { name: "恢复默认值" }).click();
        await expect(architecture.getByRole("alert")).toHaveCount(0);
        const budget = architecture.locator(".kv");
        await expect(budget).toContainText("8,396,034");
        const dense = budget.locator("div").filter({ hasText: "完整矩阵前向" });
        const ideal = budget.locator("div").filter({ hasText: "理想因果前向" });
        await expect(dense).toContainText("17.839M");
        await expect(ideal).toContainText("16.269M");
        const length = architecture.getByRole("textbox", { name: "实际输入长度 N" });
        await length.fill("1");
        await expect(architecture.getByRole("textbox", { name: "最大上下文长度" })).toHaveValue("512");
        await expect(dense).toContainText("14.700M");
        await expect(ideal).toContainText("14.700M");
        await expectNoHorizontalScroll(page);
        await length.fill("513");
        await expect(architecture.getByRole("alert")).toContainText("[1, 512]");
        await architecture.getByRole("button", { name: "恢复默认值" }).click();

        const paste = ablation.getByLabel("或粘贴 JSON 文本");
        const submit = ablation.getByRole("button", { name: "校验并导入粘贴的 JSON" });
        const alert = ablation.getByRole("alert");
        const required = ['section[aria-labelledby="wb-abl-h"] .err[role="alert"]'];
        const invalid = [
          { value: "{oops", state: "json-syntax-error", error: "不是合法的 JSON" },
          { value: JSON.stringify({ ...fixture, runs: [] }), state: "no-runs", error: "runs" },
          { value: JSON.stringify({ schemaVersion: 0, runs: [{}] }), state: "long-schema-errors", error: "runs.0" },
        ];
        for (const { value, state, error } of invalid) {
          await paste.fill(value);
          await submit.click();
          await expect(alert).toContainText(error);
          if (state === "long-schema-errors") {
            const problems = await alert.getByRole("listitem").allTextContents();
            expect(problems.length).toBeGreaterThan(4);
            expect(problems.join(" ").length).toBeGreaterThan(150);
          }
          await expectNoHorizontalScroll(page);
          await assertSurfaceGaps(
            page,
            {
              stateId: `workbench-ablation-${state}`,
              soft: true,
              proof: `使用工作台内的真实导入表单，显示 ${(await alert.innerText()).trim()}`,
              required,
            },
            test.info(),
          );
        }

        const file = ablation.getByLabel("导入 Python 导出的 JSON 文件");
        await file.setInputFiles({
          name: "looplab-real-ablation.json",
          mimeType: "application/json",
          buffer: Buffer.from(JSON.stringify(fixture)),
        });
        await expect(ablation.getByText("外部未验证 · V1 legacy")).toBeVisible();
        await expect(ablation.getByText(/本地文件：looplab-real-ablation.json/)).toBeVisible();
        await expect(ablation.getByText("历史预算口径（legacy）")).toBeVisible();
        await expect(ablation.getByText(/每组实际处理 460,800 个位置/)).toHaveCount(0);
        await expect(ablation.getByRole("columnheader", { name: "监督位置" })).toBeVisible();
        await expect(ablation.locator("table", { hasText: "执行参数 / token" }).locator("tbody tr")).toHaveCount(8);
        await expect(alert).toHaveCount(0);
        await assertSurfaceGaps(
          page,
          {
            stateId: "workbench-ablation-file-result",
            soft: true,
            proof: "从工作台导入本地真实数据文件，显示来源、历史预算口径及 8 行汇总。",
            required: ['section[aria-labelledby="wb-abl-h"] .lab .note', 'section[aria-labelledby="wb-abl-h"] .lab .note.warn'],
          },
          test.info(),
        );
        await ablation.getByRole("button", { name: "清空已导入数据" }).click();
        await expect(ablation.getByRole("status")).toContainText("还没有导入实验数据");
        await expect(ablation.locator("table", { hasText: "执行参数 / token" })).toHaveCount(0);
        await assertSurfaceGaps(
          page,
          {
            stateId: "workbench-ablation-cleared",
            soft: true,
            proof: "点击清空后，汇总表移除，空状态可见。",
            required: ['section[aria-labelledby="wb-abl-h"] .empty[role="status"]'],
          },
          test.info(),
        );
      });
    }
  });
}
