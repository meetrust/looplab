import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { REFERENCE_CONFIG } from "../src/params.ts";
import { parseExperimentBundle } from "../src/schema.ts";
import {
  MAX_BUNDLE_BYTES,
  classifyExperimentScale,
  experimentV2JsonSchema,
  parseExperimentBundleV2,
  validateExperimentBundleV2,
} from "../src/schema-v2.ts";

const read = (file: string) => readFileSync(new URL(file, import.meta.url), "utf8");
const fixture = read("../../../fixtures/exchange/o14-valid.json");
const cases: { label: string; valid: boolean; edits: Edit[] }[] = JSON.parse(read("../../../fixtures/exchange/o14-cases.json"));

type Edit = { path: (string | number)[]; copy?: (string | number)[]; delete?: boolean; value?: unknown };

function at(target: unknown, path: (string | number)[]): unknown {
  for (const part of path) target = (target as Record<string | number, unknown>)[part];
  return target;
}

describe("frozen V2 experiment exchange", () => {
  for (const c of cases) {
    it(c.label, () => {
      const bundle: unknown = JSON.parse(fixture);
      for (const e of c.edits) {
        const parent = at(bundle, e.path.slice(0, -1)) as Record<string | number, unknown>;
        const part = e.path.at(-1);
        if (part === undefined) throw new Error("malformed fixture edit");
        if (e.delete) {
          if (Array.isArray(parent)) parent.splice(Number(part), 1);
          else delete parent[part];
        } else {
          parent[part] = structuredClone(e.copy ? at(bundle, e.copy) : e.value);
        }
      }
      const result = validateExperimentBundleV2(bundle);
      expect(result.ok, result.ok ? undefined : result.errors.join("\n")).toBe(c.valid);
      if (result.ok) expect(result.trust).toBe("unverified");
    });
  }

  it("uses the frozen structural schema and O-08 loss", () => {
    const schema = read("../../../python/src/looplab/experiment-bundle-v2.schema.json");
    expect(JSON.stringify(experimentV2JsonSchema(), null, 2) + "\n").toBe(schema);
    const result = parseExperimentBundleV2(fixture);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.runs[0]?.final?.validation.loss).toBe(10 / 8);
  });

  it.each(["NaN", "Infinity", "-Infinity", "1e309"])("rejects raw non-finite content %s", (value) => {
    expect(parseExperimentBundleV2(fixture.replace('"lmLoss": 1.5', `"lmLoss": ${value}`)).ok).toBe(false);
  });

  it("rejects duplicate key aliases and bounds raw input", () => {
    const duplicate = fixture.replace('"schemaVersion": 2', String.raw`"schemaVersion": 2, "\u0073chemaVersion": 2`);
    expect(parseExperimentBundleV2(duplicate)).toEqual({ ok: false, errors: ["duplicate JSON key"] });
    expect(parseExperimentBundleV2("[".repeat(40) + "0" + "]".repeat(40)).ok).toBe(false);
    expect(parseExperimentBundleV2(" ".repeat(MAX_BUNDLE_BYTES + 1)).ok).toBe(false);
  });

  it("keeps all eight historical records on the V1 reader", () => {
    const historical = read("../../../python/runs/ablation-vartrack-params.json");
    const result = parseExperimentBundle(historical);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.schemaVersion).toBe(1);
      expect(result.data.runs).toHaveLength(8);
      expect(result.data.runs[0]?.budget).toHaveProperty("trainTokens");
    }
    expect(parseExperimentBundleV2(historical).ok).toBe(false);
  });

  it("classifies reference only at its actual full preset and tensor width", () => {
    const exact = { ...REFERENCE_CONFIG, fixedBeta: 1, routeMode: "renorm", balanceCoef: 0.01, ropeBase: 10000 } as const;
    expect(classifyExperimentScale(exact, 512)).toBe("reference");
    expect(classifyExperimentScale({ ...exact, vocab: 58 }, 512)).toBe("custom");
    expect(classifyExperimentScale({ ...exact, context: 768 }, 512)).toBe("custom");
    expect(classifyExperimentScale({ ...exact, f: 256 }, 512)).toBe("custom");
    expect(classifyExperimentScale(exact, 64)).toBe("custom");
  });
});
