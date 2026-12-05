/** Frozen experiment interchange. Legacy Workbench imports continue using ./schema. */
import { z } from "zod";
import {
  CAUSAL_MATMUL_ESTIMATOR,
  DENSE_MATMUL_ESTIMATOR,
  REFERENCE_CONFIG,
  SCIENCE_CONTRACT,
  countParams,
  estimateMatmulBudget,
  validateConfig,
} from "./params.ts";

export const EXPERIMENT_PROTOCOL = "looplab-experiment-v2";
export const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
const MAX_RUNS = 256;
const MAX_STEPS = 10_000;
const MAX_DEPTH = 32;
const MAX_NODES = 1_000_000;
const MAX_ERRORS = 12;
const uint = z.number().int().nonnegative();
const positiveInt = uint.min(1);
const nonnegative = z.number().nonnegative();
const ratio = nonnegative.max(1);
const fingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const id = z.string().min(1).max(160);
const text = z.string().min(1).max(4096);
const levels = z.array(positiveInt).max(128);
const finiteOrNull = nonnegative.nullable();
const variant = z.enum(["A_dense", "B_moe", "C_loop_dense", "D_loop_moe", "D_fixed", "depth_matched_moe"]);
const config = z.strictObject({
  d: positiveInt,
  heads: positiveInt,
  vocab: uint.min(2),
  context: positiveInt,
  prelude: uint,
  core: positiveInt,
  coda: uint,
  T: positiveInt,
  ffn: z.enum(["dense", "moe"]),
  E: positiveInt,
  k: positiveInt,
  f: positiveInt,
  gate: z.enum(["fixed", "learned"]),
  fixedBeta: ratio,
  routeMode: z.enum(["raw", "renorm"]),
  tieEmbeddings: z.boolean(),
  balanceCoef: nonnegative,
  ropeBase: z.number().positive(),
});
const plan = z.strictObject({
  steps: positiveInt.max(MAX_STEPS),
  batchSize: positiveInt,
  actualN: positiveInt,
  warmup: uint,
  evalEvery: positiveInt,
  evalBatches: positiveInt,
  lr: z.number().positive(),
  minLrRatio: ratio,
  weightDecay: nonnegative,
  gradClip: nonnegative,
  optimizer: z.literal("adamw"),
  betas: z.tuple([z.literal(0.9), z.literal(0.95)]),
  epsilon: z.literal(1e-8),
});
const data = z.strictObject({
  fingerprint,
  manifestFingerprint: fingerprint,
  tokenizerFingerprint: fingerprint,
  trainFingerprint: fingerprint,
  validationFingerprint: fingerprint,
  testFingerprint: fingerprint,
  evalFingerprint: fingerprint,
  trainLevels: levels,
  validationLevels: levels,
  testLevels: levels,
});
const runtime = z.strictObject({
  command: text,
  device: id,
  deviceName: id,
  dtype: z.enum(["float32", "float64", "float16", "bfloat16"]),
  torchVersion: id,
  pythonVersion: id,
  platform: text,
  threads: positiveInt,
  trainDurationScope: text,
  runWallScope: text,
  trainDurationSec: finiteOrNull,
  runWallSec: finiteOrNull,
  processedPositionsPerSec: finiteOrNull,
  supervisedPositionsPerSec: finiteOrNull,
});
const counts = {
  processedPositions: uint,
  nonPadPositions: uint,
  supervisedPositions: uint,
  paddingPositions: uint,
  examples: uint,
  optimizerUpdates: uint,
  trainDenseMatmulEstimate: uint,
  trainIdealCausalMatmulEstimate: uint,
};
const budgetTotals = z.strictObject(counts);
const stepBudget = z.strictObject({
  ...counts,
  step: positiveInt,
  B: positiveInt,
  N: positiveInt,
  batchFingerprint: fingerprint,
});
const relativeError = z.strictObject({ processedPositions: z.number(), parameters: z.number(), denseFlops: z.number() });
const matching = z.strictObject({
  referenceRunId: id.nullable(),
  plannedRelativeError: relativeError.nullable(),
  actualRelativeError: relativeError.nullable(),
  status: z.enum(["unmeasured", "matched", "unmatched"]),
});
const curvePoint = z.strictObject({
  step: positiveInt,
  lmLoss: nonnegative,
  auxLoss: nonnegative,
  objective: nonnegative,
  gradNorm: nonnegative,
  lr: nonnegative,
  valLoss: finiteOrNull,
});
const result = z.strictObject({
  validation: z.strictObject({ nllTotal: nonnegative, supervisedPositions: positiveInt, loss: nonnegative, perplexity: z.number().min(1) }),
  evaluation: z
    .array(
      z.strictObject({
        split: z.enum(["validation", "test"]),
        level: positiveInt,
        difficulty: id,
        inDistribution: z.boolean(),
        sampleCount: positiveInt,
        successCount: uint,
        teacherForcedSuccessCount: uint,
      }),
    )
    .max(1024),
  traceFingerprint: fingerprint.nullable(),
});
const routeVector = z.array(uint).max(1024);
const probabilityVector = z.array(ratio).max(1024);
const routing = z.strictObject({
  processedPositions: positiveInt,
  validPositions: positiveInt,
  rows: z
    .array(
      z.strictObject({
        layer: id,
        processedCounts: routeVector,
        validCounts: routeVector,
        validMeanProbability: probabilityVector,
        validBalanceLoss: nonnegative,
      }),
    )
    .max(1024),
});
const gates = z.strictObject({
  validPositions: positiveInt,
  meanBeta: probabilityVector,
  histogram: z.array(z.array(uint).length(10)).max(1024),
});
const run = z.strictObject({
  id,
  variant,
  seed: uint,
  task: z.enum(["add", "parens", "vartrack", "corpus"]),
  scale: z.enum(["smoke", "small", "reference", "custom"]),
  status: z.enum(["completed", "failed", "blocked"]),
  reason: text.nullable(),
  config,
  plan,
  data,
  runtime,
  params: z.strictObject({ total: positiveInt, executedPerToken: positiveInt }),
  budget: z.strictObject({ steps: z.array(stepBudget).max(MAX_STEPS), totals: budgetTotals }),
  matching,
  curve: z.array(curvePoint).max(MAX_STEPS),
  final: result.nullable(),
  routing: routing.nullable(),
  gates: gates.nullable(),
  notes: z.string().max(4096),
});
export const ExperimentBundleV2 = z.strictObject({
  schemaVersion: z.literal(2),
  bundleId: id,
  experimentId: id,
  createdAt: z.iso.datetime({ offset: true }),
  generator: text,
  synthetic: z.boolean(),
  source: z.strictObject({ commit: z.string().regex(/^[0-9a-f]{40}$/), dirty: z.boolean() }),
  versions: z.strictObject({
    scienceContract: z.literal(SCIENCE_CONTRACT),
    denseEstimator: z.literal(DENSE_MATMUL_ESTIMATOR),
    idealCausalEstimator: z.literal(CAUSAL_MATMUL_ESTIMATOR),
    dataProtocol: z.enum(["task-data-v2", "corpus-data-v2"]),
    evaluationProtocol: z.enum(["prompt-only-greedy-v2", "corpus-nll-v2"]),
    experimentProtocol: z.literal(EXPERIMENT_PROTOCOL),
    checkpointProtocol: z.literal("looplab-checkpoint-v2"),
  }),
  comparison: z.strictObject({
    mode: z.enum(["standalone", "data", "params", "flops"]),
    status: z.enum(["complete", "partial"]),
    variants: z.array(variant).min(1).max(MAX_RUNS),
    seeds: z.array(uint).min(1).max(MAX_RUNS),
    threshold: ratio,
  }),
  runs: z.array(run).min(1).max(MAX_RUNS),
});
export type ExperimentBundleV2 = z.infer<typeof ExperimentBundleV2>;
type Run = z.infer<typeof run>;
type Config = z.infer<typeof config>;
type Dimensions = { processedPositions: number; parameters: number; denseFlops: number };

export function experimentV2JsonSchema(): unknown {
  return z.toJSONSchema(ExperimentBundleV2, { target: "draft-2020-12" });
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

function close(a: number, b: number, tolerance = 1e-7): boolean {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b));
}

function same(a: object, b: object): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

export function classifyExperimentScale(c: Config, actualN: number): Run["scale"] {
  const reference = { ...REFERENCE_CONFIG, fixedBeta: 1, routeMode: "renorm", balanceCoef: 0.01, ropeBase: 10000 };
  if (actualN === 512 && Object.entries(reference).every(([key, value]) => c[key as keyof Config] === value)) return "reference";
  const size = countParams(c).total;
  const dimension = Math.max(c.d, c.context, c.vocab);
  if (dimension <= 64 && size <= 2_000_000) return "smoke";
  if (dimension <= 128 && size <= 6_000_000) return "small";
  return "custom";
}

function groupKey(r: Run): string {
  return `${r.variant}:${r.seed}`;
}

function dimensions(run: Run, planned: boolean): Dimensions {
  const step = estimateMatmulBudget(run.config, run.plan.actualN, run.plan.batchSize);
  return {
    processedPositions: planned ? step.processedPositions * run.plan.steps : run.budget.totals.processedPositions,
    parameters: run.params.total,
    denseFlops: planned ? step.trainDenseStepEstimate * run.plan.steps : run.budget.totals.trainDenseMatmulEstimate,
  };
}

function relative(actual: Dimensions, reference: Dimensions): Dimensions | null {
  if (reference.processedPositions === 0 || reference.denseFlops === 0) return null;
  return {
    processedPositions: (actual.processedPositions - reference.processedPositions) / reference.processedPositions,
    parameters: (actual.parameters - reference.parameters) / reference.parameters,
    denseFlops: (actual.denseFlops - reference.denseFlops) / reference.denseFlops,
  };
}

function sameRelative(a: Dimensions | null, b: Dimensions | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    close(a.processedPositions, b.processedPositions, 1e-12) &&
    close(a.parameters, b.parameters, 1e-12) &&
    close(a.denseFlops, b.denseFlops, 1e-12)
  );
}

function knownVariant(r: Run): boolean {
  const c = r.config;
  const dense = r.variant === "A_dense" || r.variant === "C_loop_dense";
  if ((c.ffn === "dense") !== dense) return false;
  if (r.variant === "A_dense" || r.variant === "B_moe" || r.variant === "depth_matched_moe") {
    return c.prelude === 0 && c.coda === 0 && c.T === 1 && c.gate === "fixed" && c.fixedBeta === 1;
  }
  if (r.variant === "D_fixed") return c.gate === "fixed" && c.fixedBeta === 1;
  return c.gate === "learned";
}

function runErrors(r: Run, versions: ExperimentBundleV2["versions"], add: (error: string) => void): void {
  const check = (condition: boolean, message: string) => {
    if (!condition) add(`${r.id}: ${message}`);
  };
  const corpus = r.task === "corpus";
  check(
    corpus === (versions.dataProtocol === "corpus-data-v2") && corpus === (versions.evaluationProtocol === "corpus-nll-v2"),
    "task protocol",
  );
  const { config: c, plan: p, budget: b, runtime: rt } = r;
  check(knownVariant(r) && !validateConfig(c).some((i) => i.level === "error"), "model config");
  const params = countParams(c);
  check(params.total === r.params.total && params.executedPerToken === r.params.executedPerToken, "parameter counts");
  check(classifyExperimentScale(c, p.actualN) === r.scale, "scale/config/shape");
  check(p.warmup <= p.steps, "warmup/horizon");
  check(Object.values(dimensions(r, true)).every(Number.isSafeInteger), "unsafe planned counts");
  const steps = b.steps.length;
  check(steps === r.curve.length && steps <= p.steps, "curve and budget length");
  check(r.status === "completed" ? steps === p.steps && r.reason === null && r.final !== null : r.reason !== null, "run status/progress");
  if (r.status === "blocked") check(steps === 0 && r.final === null && r.routing === null && r.gates === null, "blocked metrics");
  const countKeys = Object.keys(counts) as (keyof typeof counts)[];
  const totals = Object.fromEntries(countKeys.map((key) => [key, 0])) as z.infer<typeof budgetTotals>;
  for (const [i, step] of b.steps.entries()) {
    const n = i + 1;
    const point = r.curve[i];
    check(step.step === n && point?.step === n, "step sequence");
    check(step.B === p.batchSize && step.N === p.actualN, "unplanned batch shape");
    const estimate = estimateMatmulBudget(c, step.N, step.B);
    check(
      step.processedPositions === estimate.processedPositions &&
        step.examples === step.B &&
        step.optimizerUpdates === 1 &&
        step.nonPadPositions >= step.B &&
        step.supervisedPositions >= 1 &&
        step.supervisedPositions <= step.nonPadPositions &&
        step.paddingPositions + step.nonPadPositions === step.processedPositions &&
        step.trainDenseMatmulEstimate === estimate.trainDenseStepEstimate &&
        step.trainIdealCausalMatmulEstimate === estimate.trainIdealCausalStepEstimate,
      "step budget arithmetic",
    );
    for (const key of countKeys) totals[key] += step[key];
    if (!point) continue;
    const lr =
      i < p.warmup
        ? (p.lr * n) / p.warmup
        : p.lr * (p.minLrRatio + (1 - p.minLrRatio) * 0.5 * (1 + Math.cos((Math.PI * (i - p.warmup)) / Math.max(1, p.steps - p.warmup))));
    check(close(point.lr, lr, 1e-12), "schedule LR");
    check(
      close(point.objective, point.lmLoss + c.balanceCoef * point.auxLoss) && (c.ffn === "moe" || point.auxLoss === 0),
      "objective arithmetic",
    );
    const evalDue = n % p.evalEvery === 0;
    check(point.valLoss !== null ? evalDue : !evalDue || (r.status === "failed" && n === steps), "periodic validation timing");
  }
  check(
    countKeys.every((key) => totals[key] === b.totals[key] && Number.isSafeInteger(totals[key])),
    "cumulative budget arithmetic",
  );
  const { trainDurationSec: seconds, runWallSec: wall, processedPositionsPerSec: processed, supervisedPositionsPerSec: supervised } = rt;
  check(
    seconds === null
      ? processed === null && supervised === null
      : seconds > 0 &&
          steps > 0 &&
          (wall === null || wall >= seconds) &&
          processed !== null &&
          supervised !== null &&
          close(processed, b.totals.processedPositions / seconds) &&
          close(supervised, b.totals.supervisedPositions / seconds),
    "timing/throughput arithmetic",
  );
  check(wall === null || wall > 0, "wall timing");
  const splitLevels = [r.data.trainLevels, r.data.validationLevels, r.data.testLevels];
  check(
    splitLevels.every((items) => new Set(items).size === items.length && (corpus ? items.length === 0 : items.length > 0)),
    "data levels",
  );
  check(new Set([r.data.trainFingerprint, r.data.validationFingerprint, r.data.testFingerprint]).size === 3, "split fingerprints");
  if (r.final) {
    const { validation: v, evaluation, traceFingerprint } = r.final;
    check(close(v.loss, v.nllTotal / v.supervisedPositions) && close(v.perplexity, Math.exp(v.loss)), "validation NLL/PPL");
    check(
      corpus ? evaluation.length === 0 && traceFingerprint === null : evaluation.length > 0 && traceFingerprint !== null,
      "evaluation protocol",
    );
    const evalKeys = new Set<string>();
    for (const group of evaluation) {
      const key = JSON.stringify([group.split, group.level, group.difficulty]);
      check(!evalKeys.has(key), "duplicate evaluation group");
      evalKeys.add(key);
      const expected = group.split === "test" ? r.data.testLevels : r.data.validationLevels;
      check(expected.includes(group.level) && group.inDistribution === r.data.trainLevels.includes(group.level), "evaluation level/ID/OOD");
      check(
        group.successCount <= group.sampleCount && group.teacherForcedSuccessCount <= group.sampleCount,
        "evaluation success denominator",
      );
    }
    if (r.status === "completed" && !corpus) {
      for (const [split, levels] of [
        ["validation", r.data.validationLevels],
        ["test", r.data.testLevels],
      ] as const) {
        check(
          levels.every((level) => evaluation.some((g) => g.split === split && g.level === level)),
          `missing final ${split} levels`,
        );
      }
    }
  }
  if (r.routing) {
    const { processedPositions: processed, validPositions: valid, rows } = r.routing;
    check(
      c.ffn === "moe" &&
        rows.length === params.effectiveDepth &&
        valid <= processed &&
        new Set(rows.map((row) => row.layer)).size === rows.length &&
        Number.isSafeInteger(processed * c.k),
      "routing execution dimension",
    );
    for (const row of rows) {
      const { processedCounts, validCounts, validMeanProbability: prob, validBalanceLoss } = row;
      check(
        [processedCounts, validCounts, prob].every((v) => v.length === c.E) &&
          sum(processedCounts) === processed * c.k &&
          sum(validCounts) === valid * c.k &&
          close(sum(prob), 1, 1e-6) &&
          validCounts.every(
            (value, i) => value <= valid && value <= (processedCounts[i] ?? -1) && (processedCounts[i] ?? Infinity) <= processed,
          ) &&
          close(validBalanceLoss, (c.E * sum(prob.map((p, i) => p * (validCounts[i] ?? NaN)))) / (valid * c.k), 1e-6),
        "routing assignments/probabilities/balance",
      );
    }
  } else if (r.status === "completed") check(c.ffn === "dense", "missing MoE routing");
  if (r.gates) {
    const { validPositions: valid, meanBeta, histogram } = r.gates;
    check(
      c.gate === "learned" &&
        meanBeta.length === c.T &&
        histogram.length === c.T &&
        histogram.every((row, i) => {
          const lower = sum(row.map((count, j) => count * (j / 10))) / valid;
          const mean = meanBeta[i];
          return sum(row) === valid && mean !== undefined && mean >= lower - 1e-6 && mean <= lower + 0.1 + 1e-6;
        }) &&
        (r.routing === null || valid === r.routing.validPositions),
      "gate histogram/dimension/denominator",
    );
  } else if (r.status === "completed") check(c.gate === "fixed", "missing learned gates");
}

function cohortErrors(bundle: ExperimentBundleV2, add: (error: string) => void): void {
  const { comparison, runs } = bundle;
  const variants = new Set(comparison.variants);
  const seeds = new Set(comparison.seeds);
  const paired = new Map<string, Run>();
  const byId = new Set<string>();
  const dimension = comparison.mode === "params" ? "parameters" : comparison.mode === "flops" ? "denseFlops" : "processedPositions";
  const check = (condition: boolean, message: string) => {
    if (!condition) add(message);
  };
  const standalone = comparison.mode === "standalone";
  const declared = variants.size * seeds.size;
  check(
    variants.size === comparison.variants.length && seeds.size === comparison.seeds.length && declared <= MAX_RUNS,
    "duplicate or oversized comparison grid",
  );
  check(
    standalone ? declared === 1 : variants.has("D_loop_moe") && variants.size >= 2,
    "comparison needs a declared D reference and another arm (or standalone)",
  );
  const base = runs[0];
  if (!base) return;
  const { f: baseF, prelude: _p, core: _c, coda: _d, T: _t, ffn: _ffn, gate: _gate, ...baseCommon } = base.config;
  for (const r of runs) {
    check(!byId.has(r.id) && !paired.has(groupKey(r)), "duplicate run ID or variant-seed");
    check(variants.has(r.variant) && seeds.has(r.seed), "undeclared variant or seed");
    byId.add(r.id);
    paired.set(groupKey(r), r);
    check(
      r.task === base.task && r.scale === base.scale && same(r.data, base.data) && same(r.plan, base.plan),
      "incompatible task/scale/data/eval/plan",
    );
    const { f, prelude: _p, core: _c, coda: _d, T: _t, ffn: _ffn, gate: _gate, ...common } = r.config;
    check(same(common, baseCommon) && (comparison.mode !== "data" || f === baseF), "incompatible model configuration");
    for (const key of [
      "device",
      "deviceName",
      "dtype",
      "torchVersion",
      "pythonVersion",
      "platform",
      "threads",
      "trainDurationScope",
      "runWallScope",
    ] as const) {
      check(r.runtime[key] === base.runtime[key], `incompatible runtime ${key}`);
    }
  }
  const configs = new Map<string, Run["config"]>();
  const finalCohort = runs.find((r) => r.status === "completed")?.final?.evaluation;
  const cohort = (rows: NonNullable<Run["final"]>["evaluation"]) =>
    rows.map((g) => JSON.stringify([g.split, g.level, g.difficulty, g.sampleCount])).sort();
  const expectedCohort = finalCohort && cohort(finalCohort);
  const batchStreams = new Map<number, Run["budget"]["steps"]>();
  for (const r of runs) {
    const previous = configs.get(r.variant);
    check(previous === undefined || same(previous, r.config), "variant config drift across seeds");
    configs.set(r.variant, r.config);
    if (r.status === "completed" && r.final && expectedCohort) {
      check(same(cohort(r.final.evaluation), expectedCohort), "incompatible evaluation sample denominators");
    }
    const stream = batchStreams.get(r.seed);
    if (stream)
      check(
        r.budget.steps.slice(0, stream.length).every((step, i) => {
          const s = stream[i];
          return (
            s !== undefined &&
            step.batchFingerprint === s.batchFingerprint &&
            step.processedPositions === s.processedPositions &&
            step.nonPadPositions === s.nonPadPositions &&
            step.supervisedPositions === s.supervisedPositions
          );
        }),
        "same-seed batch/counter mismatch",
      );
    if (!stream || r.budget.steps.length > stream.length) batchStreams.set(r.seed, r.budget.steps);
    const reference = standalone ? undefined : paired.get(`D_loop_moe:${r.seed}`);
    const match = r.matching;
    if (!reference) {
      check(
        match.referenceRunId === null &&
          match.status === "unmeasured" &&
          match.plannedRelativeError === null &&
          match.actualRelativeError === null,
        "missing D reference for claimed match",
      );
      continue;
    }
    const c = r.config;
    const d = reference.config;
    const stackedDepth = r.variant === "depth_matched_moe" ? d.prelude + d.core * d.T + d.coda : d.prelude + d.core + d.coda;
    const stacked = r.variant === "A_dense" || r.variant === "B_moe" || r.variant === "depth_matched_moe";
    check(
      stacked ? c.core === stackedDepth : c.prelude === d.prelude && c.core === d.core && c.coda === d.coda && c.T === d.T,
      "comparison topology",
    );
    const planned = relative(dimensions(r, true), dimensions(reference, true));
    const actual = r.budget.steps.length ? relative(dimensions(r, false), dimensions(reference, false)) : null;
    const status =
      actual !== null && planned !== null && r.status === "completed" && reference.status === "completed"
        ? Math.max(Math.abs(planned[dimension]), Math.abs(actual[dimension])) <= comparison.threshold
          ? "matched"
          : "unmatched"
        : "unmeasured";
    check(
      match.referenceRunId === reference.id &&
        sameRelative(match.plannedRelativeError, planned) &&
        sameRelative(match.actualRelativeError, actual) &&
        match.status === status,
      "reference matching evidence",
    );
  }
  const full = paired.size === declared && runs.every((r) => r.status === "completed");
  check((comparison.status === "complete") === full, "comparison completeness");
}

function checkTree(input: unknown): void {
  const pending: [unknown, number][] = [[input, 1]];
  let nodes = 0;
  while (pending.length) {
    const item = pending.pop();
    if (!item) break;
    const [value, depth] = item;
    if (++nodes > MAX_NODES) throw new RangeError("bundle node limit");
    if (value !== null && typeof value === "object") {
      if (depth > MAX_DEPTH) throw new RangeError("bundle nesting limit");
      if (Array.isArray(value) && value.length > MAX_STEPS) throw new RangeError("bundle array limit");
      const children = Object.values(value);
      if (children.length > (Array.isArray(value) ? MAX_STEPS : 64) || pending.length + nodes + children.length > MAX_NODES) {
        throw new RangeError("bundle structure limit");
      }
      for (const child of children) pending.push([child, depth + 1]);
    } else if (typeof value === "number" && !Number.isFinite(value)) {
      throw new RangeError("non-finite bundle number");
    }
  }
}

export type ExperimentV2ParseResult = { ok: true; data: ExperimentBundleV2; trust: "unverified" } | { ok: false; errors: string[] };

export function validateExperimentBundleV2(input: unknown): ExperimentV2ParseResult {
  try {
    checkTree(input);
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : "invalid JSON data"] };
  }
  const parsed = ExperimentBundleV2.safeParse(input);
  if (!parsed.success)
    return { ok: false, errors: parsed.error.issues.slice(0, MAX_ERRORS).map((i) => `${i.path.join(".")}: ${i.message}`) };
  const errors: string[] = [];
  const add = (error: string) => {
    if (errors.length < MAX_ERRORS && !errors.includes(error)) errors.push(error);
  };
  try {
    for (const r of parsed.data.runs) runErrors(r, parsed.data.versions, add);
    cohortErrors(parsed.data, add);
  } catch (error) {
    add(error instanceof Error ? error.message : "invalid experiment semantics");
  }
  return errors.length ? { ok: false, errors } : { ok: true, data: parsed.data, trust: "unverified" };
}

/** The raw string is required to detect duplicate names, including Unicode-escaped aliases. */
export function parseExperimentBundleV2(raw: string): ExperimentV2ParseResult {
  try {
    if (raw.length > MAX_BUNDLE_BYTES || new TextEncoder().encode(raw).length > MAX_BUNDLE_BYTES) throw new RangeError("bundle byte limit");
    const stack: (Set<string> | null)[] = [];
    let last = "";
    for (const [token] of raw.matchAll(/"(?:[^"\\]|\\.)*"|[{}[\]:]/gsu)) {
      if (token === "{" || token === "[") {
        stack.push(token === "{" ? new Set() : null);
        if (stack.length > MAX_DEPTH) throw new RangeError("bundle nesting limit");
      } else if (token === "}" || token === "]") {
        stack.pop();
      } else if (token === ":" && last.startsWith('"')) {
        const keys = stack.at(-1);
        const key: string = JSON.parse(last);
        if (keys?.has(key)) throw new SyntaxError("duplicate JSON key");
        keys?.add(key);
      }
      last = token;
    }
    return validateExperimentBundleV2(JSON.parse(raw));
  } catch (error) {
    return { ok: false, errors: [error instanceof Error ? error.message : "invalid JSON"] };
  }
}
