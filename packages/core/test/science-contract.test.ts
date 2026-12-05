import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import oracle from "../../../fixtures/science-contract-oracles.json";
import * as core from "../src/index.ts";
import { parseExperimentBundle, RunConfig } from "../src/schema.ts";

const cases = (id: string) => oracle.cases.find((c) => c.id === id)!;
const fixture = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url));
const close = (values: number[], expected: number[]) => {
  expect(values).toHaveLength(expected.length);
  values.forEach((value, i) => expect(Math.abs(value - expected[i]!)).toBeLessThan(1e-9));
};

describe("science-contract-v2 · independent oracle", () => {
  it("O-01 · protects reference parameter counts, sharing and depth", () => {
    const { expected } = cases("O-01");
    const p = core.countParams(core.REFERENCE_CONFIG);
    expect(p.total).toBe(expected.totalParams);
    expect(p.independentBlocks).toBe(expected.independentBlocks);
    expect(p.block).toBe(expected.blockParams);
    expect(p.effectiveDepth).toBe(expected.effectiveDepth);
  });

  it("O-02 · reproduces the hand-counted matmul components and both step estimates", () => {
    const { inputs, expected } = cases("O-02");
    const c = inputs.config as core.ArchConfig;
    const p = core.countParams(c);
    // The existing interface always used the ideal triangle at the configured maximum.
    expect(core.estimateBudget(c).forwardFlopsPerToken).toBe(expected.forwardIdealCausalMatmulFlopsPerPosition);
    expect(p).toMatchObject({
      independentBlocks: expected.independentBlocks,
      effectiveDepth: expected.effectiveDepth,
      block: expected.blockParams,
      total: expected.totalParams,
    });
    const b = core.estimateMatmulBudget(c, inputs.actualN!, inputs.batchSize!);
    expect(b).toMatchObject(expected);
  });

  it("O-03 · uses the two actual tensor shapes with the same configured maximum", () => {
    const { inputs, expected } = cases("O-03");
    const shapes = inputs.steps as { x: number[][] }[];
    const estimates = shapes.map(({ x }, i) => {
      const row = (expected.steps as Record<string, number>[])[i]!;
      const b = core.estimateMatmulBudget(inputs.config as core.ArchConfig, x[0]!.length, x.length);
      expect(b.processedPositions).toBe(row.processedPositions);
      expect(b.trainDenseStepEstimate).toBe(row.trainDenseMatmulEstimate);
      expect(b.trainIdealCausalStepEstimate).toBe(row.trainIdealCausalMatmulEstimate);
      return b;
    });
    expect(estimates.reduce((sum, b) => sum + b.trainDenseStepEstimate, 0)).toBe(expected.total?.trainDenseMatmulEstimate);
    expect(estimates.reduce((sum, b) => sum + b.trainIdealCausalStepEstimate, 0)).toBe(expected.total?.trainIdealCausalMatmulEstimate);
  });

  it("O-04 · preserves and verifies both eight-run historical files and derives both budgets", () => {
    const { inputs, expected } = cases("O-04");
    const [python, web] = inputs.sourcePaths!.map(fixture);
    expect(python!.equals(web!)).toBe(true);
    expect(createHash("sha256").update(python!).digest("hex")).toBe(inputs.sha256);
    const parsed = parseExperimentBundle(python!.toString());
    if (!parsed.ok) throw new Error(parsed.errors.join("\n"));
    expect(parsed.data.runs).toHaveLength(expected.historicalRuns!);
    for (const run of parsed.data.runs) {
      const row = expected.variants!.find(({ variant }) => variant === run.variant)!;
      expect(row.seeds).toContain(run.seed);
      expect(run.params.total).toBe(row.totalParams);
      expect(run.budget.trainTokens).toBe(expected.supervisedPositionsPerRun);
      expect(run.budget.trainFlopsEstimate).toBe(row.legacyFlops);
      const c = { ...run.config, fixedBeta: run.config.fixedBeta ?? undefined };
      const legacy = core.estimateBudget(c);
      expect(legacy.trainFlopsPerToken).toBe(row.idealTrainFlopsPerPosition);
      expect(legacy.trainFlopsPerToken * run.budget.trainTokens).toBe(row.legacyFlops);
    }
    for (const run of parsed.data.runs) {
      const row = expected.variants!.find(({ variant }) => variant === run.variant)!;
      const c = { ...run.config, fixedBeta: run.config.fixedBeta ?? undefined };
      const b = core.estimateMatmulBudget(c, inputs.actualN!, inputs.batchSize);
      expect(b.trainDenseMatmulFlopsPerPositionEstimate).toBe(row.denseTrainFlopsPerPosition);
      expect(b.trainDenseStepEstimate * (inputs.steps as number)).toBe(row.denseReestimate);
      expect(b.trainIdealCausalStepEstimate * (inputs.steps as number)).toBe(row.idealReestimate);
    }
  });

  it("O-05 · agrees at N=1 and distinguishes fixed gate, untied head and dense FFN", () => {
    const { inputs, expected } = cases("O-05");
    for (const [i, { actualN, ...overrides }] of inputs.configOverrides!.entries()) {
      if (!("actualN" in inputs.configOverrides![i]!)) throw new Error("Missing actualN in O-05");
      const c = { ...inputs.baseConfig, ...overrides } as core.ArchConfig;
      const row = (expected.cases as Record<string, number>[])[i]!;
      const b = core.estimateMatmulBudget(c, actualN!);
      expect(core.countParams(c).total).toBe(row.totalParams);
      expect(b.effectiveDepth).toBe(row.effectiveDepth);
      expect(b.trainDenseMatmulFlopsPerPositionEstimate).toBe(row.trainDensePerPositionEstimate);
      expect(b.trainIdealCausalMatmulFlopsPerPositionEstimate).toBe(row.trainIdealPerPositionEstimate);
    }
  });

  it("O-06 · retains exact ties, near ties, raw top-1 and k=E", () => {
    const { inputs, expected } = cases("O-06");
    const rows = inputs.rows as { logits: number[]; k: number; mode: core.RouteMode }[];
    const routes = rows.map(({ logits, k, mode }) => core.route([logits], k, mode));
    expect(routes.map((r) => r.tokens[0]!.experts)).toEqual(expected.selectedExpertIds);
    const r = routes[0]!;
    const uniform = expected.uniformTop2!;
    close(r.tokens[0]!.probs, uniform.probs);
    close(r.tokens[0]!.weights, uniform.weights);
    expect(r.counts).toEqual(uniform.counts);
    close(r.f, uniform.slotFractions);
    expect(r.balanceLoss).toBe(uniform.balanceLoss);
    expect(routes[2]!.tokens[0]!.weights[0]).toBe(expected.uniformTop1RawWeight);
    expect(core.route([[0, 0, 2, 0]], 2).tokens[0]!.experts).toEqual([2, 0]);
  });

  it("O-07 · verifies literal expert rows, routing slots and independent weighted sum", () => {
    const { inputs, expected } = cases("O-07");
    const r = core.route(
      inputs.probabilityRows!.map((p) => p.map(Math.log)),
      inputs.k!,
      inputs.mode as core.RouteMode,
    );
    expect(r.tokens.map((t) => t.experts)).toEqual(expected.indices);
    r.tokens.forEach((t, i) => close(t.weights, expected.weights![i]!));
    expect(r.counts).toEqual(expected.counts);
    close(r.f, expected.slotFractions!);
    close(r.pBar, expected.pBar!);
    expect(r.balanceLoss).toBeCloseTo(expected.balanceLoss!, 9);
    const calls: number[][] = [];
    const output = core.combine(r, (e, t) => {
      calls.push([e, t]);
      return [e + 1, t + 1];
    });
    expect(calls).toEqual([
      [0, 0],
      [1, 0],
      [2, 1],
      [3, 1],
    ]);
    expect(output.calls).toBe(expected.selectedTokenExpertAssignments);
    expect(r.denseCalls).toBe(expected.denseAssignments);
    output.output.forEach((row, i) => close(row, expected.weightedOutputs![i]!));
  });

  it("O-13 · rejects incorrect dimensions, enum values, beta and numeric inputs", () => {
    const { inputs } = cases("O-13");
    for (const overrides of inputs.invalidOverrides!) {
      const c = { ...inputs.baseConfig, routeMode: "renorm", fixedBeta: 1, ...overrides };
      expect
        .soft(
          core.validateConfig(c as core.ArchConfig).filter((i) => i.level === "error"),
          JSON.stringify(overrides),
        )
        .not.toHaveLength(0);
      expect.soft(() => core.countParams(c as core.ArchConfig), JSON.stringify(overrides)).toThrow();
      expect.soft(RunConfig.safeParse(c).success, JSON.stringify(overrides)).toBe(false);
    }
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) {
      expect
        .soft(core.validateConfig({ ...core.REFERENCE_CONFIG, d: bad }))
        .toContainEqual(expect.objectContaining({ field: "d", level: "error" }));
      expect.soft(() => core.route([[bad, 0]], 1)).toThrow();
      expect.soft(() => core.estimateMatmulBudget(core.REFERENCE_CONFIG, bad)).toThrow();
    }
    for (const overrides of [{ balanceCoef: -1 }, { balanceCoef: Number.POSITIVE_INFINITY }, { ropeBase: 0 }, { ropeBase: Number.NaN }]) {
      const c = { ...core.REFERENCE_CONFIG, fixedBeta: 1, routeMode: "renorm", ...overrides };
      expect.soft(core.validateConfig(c as core.ArchConfig).filter((i) => i.level === "error")).not.toHaveLength(0);
      expect.soft(RunConfig.safeParse(c).success).toBe(false);
    }
    expect.soft(() => core.route([[0, 0]], 1, "unknown" as core.RouteMode)).toThrow();
    expect.soft(() => core.topK([0, Number.NaN], 1)).toThrow();
    expect.soft(() => core.countParams({ ...core.REFERENCE_CONFIG, d: Number.MAX_SAFE_INTEGER - 7 })).toThrow();
    expect.soft(() => core.estimateMatmulBudget(core.REFERENCE_CONFIG, 513)).toThrow();
    expect.soft(() => core.estimateMatmulBudget(core.REFERENCE_CONFIG, 512, Number.MAX_SAFE_INTEGER)).toThrow();
    expect.soft(RunConfig.safeParse({ ...core.REFERENCE_CONFIG, gate: "fixed", routeMode: "renorm", fixedBeta: null }).success).toBe(false);
  });
});
