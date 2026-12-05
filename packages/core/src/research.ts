import type { ExperimentBundleV2 } from "./schema-v2.ts";
import { meanStd, standardError } from "./stats.ts";

export type StudyRun = ExperimentBundleV2["runs"][number];
export type StudyVariant = StudyRun["variant"];
export type EvaluationRow = NonNullable<StudyRun["final"]>["evaluation"][number];
export type EvaluationCounts = Pick<EvaluationRow, "level" | "sampleCount" | "successCount" | "teacherForcedSuccessCount">;
export type ComparisonDimension = "processedPositions" | "parameters" | "denseFlops";
export type Sample = ReturnType<typeof summarizeSample>;

export function summarizeSample(values: readonly (number | null | undefined)[]) {
  const finite = values.filter((x): x is number => x != null && Number.isFinite(x));
  const n = finite.length;
  const rejected = values.length - n;
  if (!n) return { n, mean: null, sampleSD: null, sem: null, rejected };
  const { m, s } = meanStd(finite);
  const mean = Number.isFinite(m) ? m : null;
  const sampleSD = n > 1 && Number.isFinite(s) ? s : null;
  return { n, mean, sampleSD, sem: sampleSD === null ? null : standardError(sampleSD, n), rejected };
}

export const MATCH_DIMENSION = { data: "processedPositions", params: "parameters", flops: "denseFlops" } as const;

export interface Measurement {
  id: string;
  split: EvaluationRow["split"];
  levels: readonly number[];
  difficulty?: string;
  inDistribution?: boolean;
  denominator?: number;
  extraCounts?: Readonly<Record<string, EvaluationCounts>>;
}

export interface SeedPair {
  seed: number;
  leftId?: string;
  rightId?: string;
  exclusion?: readonly string[];
}

export interface Contrast {
  leftVariant: StudyVariant;
  rightVariant: StudyVariant;
  pairs: readonly SeedPair[];
  measurement: Measurement;
}

export const evaluationKey = (row: EvaluationRow) =>
  JSON.stringify([row.split, row.level, row.difficulty, row.inDistribution, row.sampleCount]);

function validCounts({ sampleCount, successCount, teacherForcedSuccessCount }: EvaluationCounts): boolean {
  return (
    Number.isSafeInteger(sampleCount) &&
    sampleCount > 0 &&
    [successCount, teacherForcedSuccessCount].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= sampleCount)
  );
}

function countsFor(run: StudyRun | null | undefined, metric: Measurement): EvaluationCounts[] {
  if (run?.status !== "completed" || !run.final) return [];
  if (metric.extraCounts) {
    const row = metric.extraCounts[run.id];
    return row
      ? [
          {
            level: metric.levels[0]!,
            sampleCount: row.sampleCount,
            successCount: row.successCount,
            teacherForcedSuccessCount: row.teacherForcedSuccessCount,
          },
        ]
      : [];
  }
  return metric.levels.flatMap((level) => {
    const sameLevel = run.final!.evaluation.filter(
      (row) =>
        row.split === metric.split &&
        row.level === level &&
        (metric.difficulty === undefined || row.difficulty === metric.difficulty) &&
        (metric.inDistribution === undefined || row.inDistribution === metric.inDistribution),
    );
    if (!sameLevel.length || !sameLevel.every(validCounts)) return [];
    return [
      {
        level,
        sampleCount: sameLevel.reduce((sum, row) => sum + row.sampleCount, 0),
        successCount: sameLevel.reduce((sum, row) => sum + row.successCount, 0),
        teacherForcedSuccessCount: sameLevel.reduce((sum, row) => sum + row.teacherForcedSuccessCount, 0),
      },
    ];
  });
}

function compatibilityKey(run: StudyRun, mode: ExperimentBundleV2["comparison"]["mode"]): string {
  const { f, prelude: _prelude, core: _core, coda: _coda, T: _T, ffn: _ffn, gate: _gate, ...common } = run.config;
  const { device, deviceName, dtype, torchVersion, pythonVersion, platform, threads, trainDurationScope, runWallScope } = run.runtime;
  return JSON.stringify([
    run.task,
    run.scale,
    run.data,
    run.plan,
    common,
    mode === "data" ? f : null,
    device,
    deviceName,
    dtype,
    torchVersion,
    pythonVersion,
    platform,
    threads,
    trainDurationScope,
    runWallScope,
  ]);
}

function indexRuns(runs: StudyRun[]) {
  const bySlot = new Map<string, StudyRun | null>();
  const ids = new Set<string>();
  const duplicateIds = new Set<string>();
  for (const run of runs) {
    const key = `${run.variant}:${run.seed}`;
    bySlot.set(key, bySlot.has(key) ? null : run);
    if (ids.has(run.id)) duplicateIds.add(run.id);
    ids.add(run.id);
  }
  for (const [key, run] of bySlot) {
    if (run && duplicateIds.has(run.id)) bySlot.set(key, null);
  }
  return bySlot;
}

function mismatch(run: StudyRun | null | undefined, label: string, expectedId?: string) {
  if (run === undefined) return `${label}：缺少 Run`;
  if (run === null) return `${label}：Run ID 或 variant-seed 重复`;
  if (expectedId !== undefined && expectedId !== run.id) return `${label}：与登记 Run ID 不符`;
  if (run.status !== "completed" || !run.final) return `${label}：${run.status} · ${run.reason ?? "缺少计划终点"}`;
  return null;
}

function score(rows: EvaluationCounts[]) {
  if (!rows.length || !rows.every(validCounts)) return null;
  return summarizeSample(rows.map((row) => row.successCount / row.sampleCount)).mean;
}

/** 单次分析仅使用同一个已校验 V2 分片的比较协议。种子、终点、参照和分母逐对核验。 */
export function analyzeContrasts(bundle: ExperimentBundleV2, contrasts: readonly Contrast[]) {
  const bySlot = indexRuns(bundle.runs);
  return contrasts.map((contrast) => {
    const { leftVariant, rightVariant, measurement } = contrast;
    const visited = new Set<number>();
    const repeated = new Set<number>();
    for (const { seed } of contrast.pairs) {
      if (visited.has(seed)) repeated.add(seed);
      visited.add(seed);
    }
    const pairs = contrast.pairs.map(({ seed, leftId, rightId, exclusion = [] }) => {
      const left = bySlot.get(`${leftVariant}:${seed}`);
      const right = bySlot.get(`${rightVariant}:${seed}`);
      const ref = bySlot.get(`D_loop_moe:${seed}`);
      const leftCounts = countsFor(left, measurement);
      const rightCounts = countsFor(right, measurement);
      const reasons = [...exclusion];
      const invalid = mismatch(left, leftVariant, leftId) ?? mismatch(right, rightVariant, rightId);
      if (repeated.has(seed)) reasons.push("登记种子重复");
      if (invalid && !reasons.length) reasons.push(invalid);
      if (left?.final && right?.final && !invalid && !reasons.length) {
        const mode = bundle.comparison.mode;
        if (mode === "standalone" || ref?.status !== "completed" || !ref.final) reasons.push("缺少同种子的 D 参照终点");
        else if (
          compatibilityKey(left, mode) !== compatibilityKey(right, mode) ||
          compatibilityKey(left, mode) !== compatibilityKey(ref, mode)
        )
          reasons.push("任务、规模、数据、配置策略或运行环境不一致");
        else if ([left, right].some((run) => run.matching.referenceRunId !== ref.id || run.matching.status !== "matched"))
          reasons.push("预算未达到登记阈值或无法测量");
        else if (
          leftCounts.length !== measurement.levels.length ||
          rightCounts.length !== measurement.levels.length ||
          leftCounts.some(
            (row, i) =>
              row.sampleCount <= 0 ||
              row.sampleCount !== rightCounts[i]?.sampleCount ||
              (measurement.denominator !== undefined && row.sampleCount !== measurement.denominator),
          )
        )
          reasons.push("评估分层缺失或样本分母不一致");
      }
      const l = score(leftCounts);
      const r = score(rightCounts);
      if (!reasons.length && (l === null || r === null)) reasons.push("没有有限的配对指标");
      const difference = !reasons.length && l !== null && r !== null ? l - r : null;
      return {
        seed,
        left: left?.id ?? leftId ?? null,
        right: right?.id ?? rightId ?? null,
        leftCounts,
        rightCounts,
        difference,
        exclusionReasons: reasons,
        leftMatching: left?.matching ?? null,
        rightMatching: right?.matching ?? null,
      };
    });
    return { contrast, pairs, ...summarizeSample(pairs.map((pair) => pair.difference)) };
  });
}

export type ContrastResult = ReturnType<typeof analyzeContrasts>[number];

/** 同一分片、变体及实际分层分母下，每个 seed 只贡献一次生成 EM。 */
export function summarizeStrata(bundle: ExperimentBundleV2, split: EvaluationRow["split"]) {
  const groups = new Map<
    string,
    { variant: StudyVariant; stratum: EvaluationRow; runs: { runId: string; seed: number; successCount: number; sampleCount: number }[] }
  >();
  for (const run of indexRuns(bundle.runs).values()) {
    if (!run?.final || run.status !== "completed") continue;
    const cohort = compatibilityKey(run, bundle.comparison.mode);
    const configuration = JSON.stringify(run.config);
    for (const row of run.final.evaluation) {
      if (row.split !== split || !validCounts(row)) continue;
      const key = JSON.stringify([run.variant, cohort, configuration, evaluationKey(row)]);
      const group = groups.get(key) ?? { variant: run.variant, stratum: row, runs: [] };
      group.runs.push({ runId: run.id, seed: run.seed, successCount: row.successCount, sampleCount: row.sampleCount });
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ variant, stratum, runs }) => ({
    variant,
    split,
    level: stratum.level,
    difficulty: stratum.difficulty,
    inDistribution: stratum.inDistribution,
    seeds: runs,
    ...summarizeSample(runs.map((r) => r.successCount / r.sampleCount)),
  }));
}
