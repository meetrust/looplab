import { analyzeContrasts, summarizeSample, summarizeStrata } from "@looplab/core";
import { parseExperimentBundleV2 } from "@looplab/core/schema-v2";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "vitest";
import { buildContrasts, isPrimary, type LoadedStudy, studyIndex } from "./formal-study";
import { importExperimentJson } from "./experiment-import";

const root = resolve(import.meta.dirname, "../../public/research/phase-03c");
const read = (file: string) => readFileSync(resolve(root, file));
const inputs: LoadedStudy["inputs"] = JSON.parse(read("analysis-inputs.json").toString("utf8"));
const all = studyIndex.shards.map((shard) => {
  const raw = read(shard.file);
  const loaded = parseExperimentBundleV2(raw.toString("utf8"));
  if (!loaded.ok) throw new Error(loaded.errors.join(" · "));
  return { bundle: loaded.data, shard, inputs };
});

test("六份正式 V2 原件与来源索引一致，复用 D 只计入一个逻辑 Run", () => {
  const logical = new Map<string, (typeof all)[number]["bundle"]["runs"][number]>();
  const reused: string[] = [];
  let members = 0;
  let testRows = 0;
  for (const { bundle, shard } of all) {
    const raw = read(shard.file);
    expect(raw.length).toBe(shard.bytes);
    expect(createHash("sha256").update(raw).digest("hex")).toBe(shard.sha256);
    expect(bundle.source).toEqual({ commit: studyIndex.release.commit, dirty: false });
    expect(bundle.synthetic).toBe(false);
    expect(bundle.bundleId).toBe(shard.id);
    for (const run of bundle.runs) {
      members++;
      if (logical.has(run.id)) {
        expect(run).toEqual(logical.get(run.id));
        reused.push(run.id);
      } else {
        logical.set(run.id, run);
        testRows += (run.final?.evaluation ?? []).filter((row) => row.split === "test").reduce((n, row) => n + row.sampleCount, 0);
      }
    }
  }
  expect(members).toBe(93);
  expect(logical.size).toBe(90);
  expect(testRows).toBe(79616);
  expect(reused.sort()).toEqual([...studyIndex.reusedReferenceIds].sort());
  expect([...logical.values()].filter((run) => run.status === "completed")).toHaveLength(89);
  const missing = logical.get("parens-data-A_dense-s2")!;
  expect(missing.final).toBeNull();
  expect(missing.status).toBe("failed");
  expect(missing.budget.totals.optimizerUpdates).toBe(150);
  for (const [file, info] of Object.entries(studyIndex.sidecars)) {
    const raw = read(file);
    expect(raw.length).toBe(info.bytes);
    expect(createHash("sha256").update(raw).digest("hex")).toBe(info.sha256);
  }
  const rules = JSON.parse(read("baselines.json").toString("utf8"));
  expect(rules.vartrack.find((row: { key: string[] }) => row.key[0] === "all")).toEqual({
    key: ["all"],
    firstNumeric: 743,
    referencedRoot: 896,
    sampleCount: 896,
  });
  expect(rules.parens.find((row: { key: string[] }) => row.key[0] === "all")).toEqual({
    key: ["all"],
    countOnly: 768,
    sampleCount: 1024,
  });
});

test("产品分析复算主要、次要、机制对照和全部 Test 分层", () => {
  const contrasts = all.flatMap((study) =>
    analyzeContrasts(study.bundle, buildContrasts(study.bundle, study)).map((row) => ({
      ...row,
      cohort: study.shard.id.replace(/-(main|controls)-1$/, ""),
      primary: isPrimary(study.shard, row.contrast),
    })),
  );
  expect(contrasts).toHaveLength(144);
  const registered = new Map(
    contrasts.flatMap((result) => result.pairs.map((pair) => [`${pair.left}/${pair.right}`, pair.difference !== null] as const)),
  );
  expect(registered.size).toBe(69);
  expect([...registered.values()].filter(Boolean)).toHaveLength(68);
  const main = contrasts.filter((row) => row.primary);
  expect(main).toHaveLength(1);
  const result = main[0]!;
  expect(result.n).toBe(5);
  expect(result.mean).toBeCloseTo(-13 / 960, 12);
  expect(result.sampleSD).toBeCloseTo(0.075214897567, 12);
  expect(result.sem).toBeCloseTo(0.033637124776, 12);
  expect(result.pairs.map((p) => p.leftCounts.map((r) => r.successCount))).toEqual([
    [106, 110, 98],
    [111, 104, 94],
    [110, 109, 91],
    [111, 108, 99],
    [105, 97, 57],
  ]);
  const parens = contrasts.find((r) => r.cohort === "parens-data" && r.contrast.rightVariant === "A_dense");
  expect(parens?.n).toBe(2);
  expect(parens?.pairs.find((pair) => pair.seed === 2)).toMatchObject({ difference: null, rightCounts: [] });
  const strata = all.flatMap(({ bundle, shard }) =>
    summarizeStrata(bundle, "test")
      .filter((row) => !shard.id.includes("-controls-") || row.variant !== "D_loop_moe")
      .map((row) => ({ ...row, cohort: shard.id.replace(/-(main|controls)-1$/, "") })),
  );
  expect(strata).toHaveLength(154);
  if (process.env.LOOPLAB_STUDY_COMPUTATION) {
    const exported = contrasts.map(({ contrast, ...row }) => ({
      ...row,
      leftVariant: contrast.leftVariant,
      rightVariant: contrast.rightVariant,
      measurement: contrast.measurement.id,
    }));
    writeFileSync(process.env.LOOPLAB_STUDY_COMPUTATION, JSON.stringify({ contrasts: exported, strata }, null, 2));
  }
});

test("缺失、单个样本和非有限指标保留真实有效 n", () => {
  expect(summarizeSample([null, Number.POSITIVE_INFINITY])).toMatchObject({ n: 0, mean: null, sampleSD: null, sem: null, rejected: 2 });
  expect(summarizeSample([1, Number.NaN])).toMatchObject({ n: 1, mean: 1, sampleSD: null, sem: null, rejected: 1 });
  expect(summarizeSample([1, 1])).toMatchObject({ n: 2, mean: 1, sampleSD: 0, sem: 0 });
});

test("配对拒绝缺 D、阻塞终点、重复、设备与分母冲突以及预算不匹配", () => {
  const study = all.find((row) => row.shard.id === studyIndex.primaryShard)!;
  const { bundle } = study;
  const main = buildContrasts(bundle, study).find((row) => isPrimary(study.shard, row))!;
  const target = "vartrack-flops-A_dense-s0";
  const variant = bundle.runs.find((run) => run.id === target)!;
  const outcomes = [
    { ...bundle, runs: bundle.runs.filter((run) => run.id !== "vartrack-flops-D_loop_moe-s0") },
    { ...bundle, runs: [...bundle.runs, { ...variant, id: "another-A-with-same-seed" }] },
    { ...bundle, runs: [...bundle.runs, { ...variant, seed: 999 }] },
    ...[
      { ...variant, status: "blocked", final: null } as const,
      { ...variant, runtime: { ...variant.runtime, device: "different-cpu" } },
      { ...variant, matching: { ...variant.matching, status: "unmatched" as const } },
      {
        ...variant,
        final: { ...variant.final!, evaluation: variant.final!.evaluation.map((r) => (r.level === 8 ? { ...r, sampleCount: 129 } : r)) },
      },
      {
        ...variant,
        final: { ...variant.final!, evaluation: variant.final!.evaluation.map((r) => (r.level === 8 ? { ...r, successCount: NaN } : r)) },
      },
      { ...variant, data: { ...variant.data, evalFingerprint: "a".repeat(64) } },
    ].map((replacement) => ({ ...bundle, runs: bundle.runs.map((run) => (run.id === target ? replacement : run)) })),
  ];
  for (const candidate of outcomes) {
    const row = analyzeContrasts(candidate, [main])[0]!;
    expect(row.n).toBe(4);
    expect(row.pairs[0]).toMatchObject({ difference: null });
    expect(row.pairs[0]?.exclusionReasons.length).toBeGreaterThan(0);
  }
});

test("跨 Seed 汇总按配置、评估指纹和运行环境分组", () => {
  const { bundle } = all.find((row) => row.shard.id === studyIndex.primaryShard)!;
  const runs = bundle.runs.map((run) =>
    run.variant !== "A_dense"
      ? run
      : run.seed === 0
        ? { ...run, runtime: { ...run.runtime, dtype: "bfloat16" as const } }
        : run.seed === 1
          ? { ...run, data: { ...run.data, evalFingerprint: "a".repeat(64) } }
          : run.seed === 2
            ? { ...run, config: { ...run.config, f: run.config.f + 1 } }
            : run,
  );
  const strata = summarizeStrata({ ...bundle, runs }, "test").filter((row) => row.variant === "A_dense" && row.level === 8);
  expect(strata.map((row) => row.seeds.map((item) => item.seed))).toEqual([[0], [1], [2], [3, 4]]);
  expect(strata.slice(0, 3).every((row) => row.sampleSD === null && row.sem === null)).toBe(true);
});

test("生产导入拒绝 Unicode 转义的重复键与文件边界外输入", () => {
  const raw = read("vartrack-flops-main-1.json").toString("utf8");
  const duplicate = raw.replace(/"schemaVersion"\s*:/, '"schemaVersion": 2, "\\u0073chemaVersion":');
  expect(importExperimentJson(duplicate)).toMatchObject({ ok: false, errors: ["duplicate JSON key"] });
  expect(importExperimentJson("汉".repeat(5_600_000))).toMatchObject({ ok: false, errors: ["JSON 文件大小超过 16 MiB"] });
  expect(importExperimentJson('{"schemaVersion":1,"runs":[],"x":1e999}')).toMatchObject({ ok: false });
  expect(importExperimentJson('{"schemaVersion":1,"runs":[],"x":' + "[".repeat(32) + "0" + "]".repeat(32) + "}")).toMatchObject({
    ok: false,
  });
});
