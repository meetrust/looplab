import { expect, test } from "@playwright/test";
import type { ExperimentBundle } from "@looplab/core/schema";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { open } from "./helpers";

const legacyPath = resolve(import.meta.dirname, "../../src/content/data/ablation-vartrack-params.json");
const legacy: ExperimentBundle = JSON.parse(readFileSync(legacyPath, "utf8"));
const moe = legacy.runs.find((run) => run.id === "B_moe-s0")!;
const routing = moe.routing!;
const quick = expect.configure({ timeout: 3500 });

const defects = [
  { name: "load 为空", load: [] },
  { name: "层与行数不一致", load: routing.load.slice(0, -1) },
  { name: "专家维度不一致", load: [routing.load[0]!.slice(0, -1), ...routing.load.slice(1)] },
];

test("原始 V1 文件保留四层路由与专家负载", async ({ page }) => {
  const errors = await open(page, "/lab/ablation");
  await page.getByLabel("导入 Python 导出的 JSON 文件").setInputFiles(legacyPath);
  await expect(page.getByText("外部未验证 · V1 legacy", { exact: true })).toBeVisible();
  await expect(page.getByRole("table", { name: "运行汇总表", exact: true }).getByRole("row")).toHaveCount(9);
  await expect(page.getByLabel("路由负载（选择一组 MoE 运行）")).toHaveValue(moe.id);
  await expect(page.getByText("均匀负载为 0.25。", { exact: true })).toHaveCount(4);
  await expect(page.getByRole("alert")).toHaveCount(0);
  expect(errors).toEqual([]);
});

for (const entry of ["文件", "粘贴"] as const) {
  for (const defect of defects) {
    test(`异常 V1 路由 · ${entry} · ${defect.name} · 保留有效结果`, async ({ page }, info) => {
      const pageErrors: string[] = [];
      page.on("pageerror", (error) => pageErrors.push(String(error)));
      await open(page, "/lab/ablation");
      const file = page.getByLabel("导入 Python 导出的 JSON 文件");
      await file.setInputFiles(legacyPath);
      const table = page.getByRole("table", { name: "运行汇总表", exact: true });
      const displayedRun = page.getByLabel("路由负载（选择一组 MoE 运行）");
      await expect(table.getByRole("row")).toHaveCount(9);
      await expect(displayedRun).toHaveValue(moe.id);

      const invalid = { ...moe, routing: { ...routing, load: defect.load } };
      const alert = page.getByRole("alert");
      try {
        if (entry === "文件") {
          const runs = legacy.runs.map((run) => (run.id === moe.id ? invalid : run));
          await file.setInputFiles({
            name: "invalid-v1-routing.json",
            mimeType: "application/json",
            buffer: Buffer.from(JSON.stringify({ ...legacy, runs })),
          });
        } else {
          await page.getByLabel("或粘贴 JSON 文本").fill(JSON.stringify({ ...legacy, runs: [invalid] }));
          await page.getByRole("button", { name: "校验并导入粘贴的 JSON" }).click();
        }
        await quick(alert).toContainText(/routing\.load/);
        await expect(table.getByRole("row")).toHaveCount(9);
        await expect(displayedRun).toHaveValue(moe.id);
        await expect(page.getByText("均匀负载为 0.25。", { exact: true })).toHaveCount(4);
        expect(pageErrors).toEqual([]);
        if (defect.name === "load 为空" && info.project.name.endsWith("desktop")) {
          await alert.scrollIntoViewIfNeeded();
          await info.attach("preserved-data-rejection", { body: await page.screenshot(), contentType: "image/png" });
        }
      } finally {
        const alertText = await alert.allTextContents();
        const retainedRows = await table.getByRole("row").count();
        await info.attach("v1-routing-import", {
          body: JSON.stringify({ entry, defect: defect.name, alertText, retainedRows, pageErrors }),
          contentType: "application/json",
        });
      }
    });
  }
}
