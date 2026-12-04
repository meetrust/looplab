import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import legacy from "@/content/data/ablation-vartrack-params.json";
import { importExperimentJson } from "./experiment-import";

const run = legacy.runs.find(({ id }) => id === "B_moe-s0")!;
const routing = run.routing!;

function rawWithRouting(replacement: unknown) {
  return JSON.stringify({ ...legacy, runs: [{ ...run, routing: replacement }] });
}

test("V1 原件仍保留 B_moe-s0 的四层、四个专家及原始度量", () => {
  const raw = readFileSync(resolve(import.meta.dirname, "../content/data/ablation-vartrack-params.json"), "utf8");
  const imported = importExperimentJson(raw);
  expect(imported).toMatchObject({ ok: true, version: 1 });
  if (!imported.ok || imported.version !== 1) throw new Error("V1 原件导入失败");
  const original = imported.data.runs.find(({ id }) => id === run.id);
  expect(original?.routing?.layers).toHaveLength(4);
  expect(original?.routing?.load.map((row) => row.length)).toEqual([4, 4, 4, 4]);
  expect(original?.routing).toEqual(routing);
  expect(original?.budget.trainTokens).toBe(run.budget.trainTokens);
  expect(original?.final).toEqual(run.final);
});

test.each([
  ["有四层但 load 为空", []],
  ["少一行", routing.load.slice(0, -1)],
  ["多一行", [...routing.load, routing.load[0]]],
])("V1 拒绝路由层与负载行不一致：%s", (_label, load) => {
  expect(importExperimentJson(rawWithRouting({ ...routing, load }))).toMatchObject({
    ok: false,
    errors: [expect.stringContaining("runs.0.routing.load")],
  });
});

test.each([
  ["空行", []],
  ["少一列", routing.load[1]!.slice(0, -1)],
  ["多一列", [...routing.load[1]!, 0]],
])("V1 拒绝专家维度与配置不符：%s", (_label, row) => {
  const load = [routing.load[0], row, ...routing.load.slice(2)];
  expect(importExperimentJson(rawWithRouting({ ...routing, load }))).toMatchObject({
    ok: false,
    errors: [expect.stringContaining("runs.0.routing.load.1")],
  });
});

test.each([
  ["null", null],
  ["对象", {}],
  ["含字符串的数组", ["0", 0, 0, 1]],
  ["含越界值的数组", [-1, 0, 0, 1]],
])("V1 保留对非法负载行的冻结结构校验：%s", (_label, row) => {
  const load = [routing.load[0], row, ...routing.load.slice(2)];
  expect(importExperimentJson(rawWithRouting({ ...routing, load }))).toMatchObject({
    ok: false,
    errors: expect.arrayContaining([expect.stringContaining("runs.0.routing.load.1")]),
  });
});

test("V1 缺失路由诊断的原始 null 保留", () => {
  expect(importExperimentJson(rawWithRouting(null))).toMatchObject({ ok: true, version: 1, data: { runs: [{ routing: null }] } });
});

test("V1 路由语义错误最多报告 12 条", () => {
  const runs = Array.from({ length: 14 }, (_, i) => ({ ...run, id: `invalid-${i}`, routing: { ...routing, load: [] } }));
  const imported = importExperimentJson(JSON.stringify({ ...legacy, runs }));
  expect(imported).toMatchObject({ ok: false });
  if (imported.ok) throw new Error("非法路由数据通过校验");
  expect(imported.errors).toHaveLength(12);
  expect(imported.errors.at(-1)).toContain("runs.11.routing.load");
});
