import {
  type Contrast,
  type EvaluationCounts,
  type EvaluationRow,
  type Measurement,
  type SeedPair,
  type StudyVariant,
} from "@looplab/core";
import { type ExperimentBundleV2, parseExperimentBundleV2 } from "@looplab/core/schema-v2";
import index from "@/content/data/phase-03c-index.json";

export const studyIndex = index;
export type StudyShard = (typeof studyIndex.shards)[number];

interface RegisteredPair {
  left: string;
  right: string;
  seed: number;
  role: "primary" | "secondary descriptive" | "mechanism descriptive";
  candidateBeforeRelease: boolean;
  missingOrIneligibleReasons: string[];
}

interface StudyInputs {
  pairsByShard: Record<string, RegisteredPair[]>;
  addMulticharacter: Record<string, Omit<EvaluationCounts, "level">>;
}

interface BaselineRow {
  key: (string | number | boolean)[];
  sampleCount: number;
  firstNumeric?: number;
  referencedRoot?: number;
  countOnly?: number;
}

export type Baselines = Record<"vartrack" | "parens", BaselineRow[]>;

export function studyAsset(file: string) {
  return `${import.meta.env.BASE_URL}research/phase-03c/${file}`;
}

async function verifiedText(file: string, entry: { bytes: number; sha256: string }, signal: AbortSignal) {
  if (!globalThis.crypto?.subtle) throw new Error("浏览器无法在当前环境校验来源 SHA-256。");
  const response = await fetch(studyAsset(file), { signal, redirect: "error" });
  if (!response.ok) throw new Error(`正式研究文件读取失败（HTTP ${response.status}）。`);
  const raw = await response.arrayBuffer();
  if (raw.byteLength !== entry.bytes) throw new Error("正式研究文件长度与来源索引不符。");
  const hash = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", raw)), (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
  if (hash !== entry.sha256) throw new Error("正式研究文件 SHA-256 与来源索引不符。");
  return new TextDecoder("utf-8", { fatal: true }).decode(raw);
}

export async function loadStudyShard(shard: StudyShard, signal: AbortSignal) {
  const [raw, inputText, baselineText] = await Promise.all([
    verifiedText(shard.file, shard, signal),
    verifiedText("analysis-inputs.json", studyIndex.sidecars["analysis-inputs.json"], signal),
    verifiedText("baselines.json", studyIndex.sidecars["baselines.json"], signal),
  ]);
  const result = parseExperimentBundleV2(raw);
  if (!result.ok) throw new Error(result.errors.join(" · "));
  const bundle = result.data;
  if (bundle.bundleId !== shard.id || bundle.synthetic || bundle.source.dirty || bundle.source.commit !== studyIndex.release.commit) {
    throw new Error("正式研究分片身份与冻结 release 不符。");
  }
  return { bundle, shard, inputs: JSON.parse(inputText) as StudyInputs, baselines: JSON.parse(baselineText) as Baselines };
}

export type LoadedStudy = Awaited<ReturnType<typeof loadStudyShard>>;

export const PRIMARY_MEASUREMENT = "OOD-equal-hop";
export const PRIMARY_MIN_PAIRS = 3;

const mainSplit = "test" as const;
function measurements(rows: readonly EvaluationRow[], official: boolean): Measurement[] {
  const unique = new Map<string, Measurement>();
  for (const row of rows) {
    if (row.split !== mainSplit) continue;
    const id = row.difficulty === `hops-${row.level}` ? `hop-${row.level}` : `level-${row.level}-${row.difficulty}`;
    unique.set(id, { id, split: mainSplit, levels: [row.level], difficulty: row.difficulty, inDistribution: row.inDistribution });
  }
  if (!official) return [...unique.values()];
  if (!rows.some((row) => row.difficulty.startsWith("hops-"))) return [...unique.values()];
  return [
    { id: PRIMARY_MEASUREMENT, split: mainSplit, levels: [5, 6, 8], inDistribution: false, denominator: 128 },
    { id: "ID-equal-hop", split: mainSplit, levels: [1, 2, 3, 4], inDistribution: true, denominator: 128 },
    ...unique.values(),
  ];
}

function registeredVariant(runId: string): StudyVariant {
  return runId.split("-").at(-2) as StudyVariant;
}

export function buildContrasts(bundle: ExperimentBundleV2, study?: Pick<LoadedStudy, "inputs" | "shard">) {
  const rows = bundle.runs.flatMap((run) => run.final?.evaluation ?? []);
  const metrics = measurements(rows, Boolean(study));
  const testsPlanned = bundle.runs.some((run) => run.data.testLevels.length > 0);
  if (study?.shard.id === "add-data-main-1") {
    const extraCounts = Object.fromEntries(
      Object.entries(study.inputs.addMulticharacter).map(([id, counts]) => [id, { ...counts, level: 1 }]),
    );
    metrics.push({ id: "multicharacter", split: mainSplit, levels: [1], extraCounts });
  }
  if (!metrics.length && testsPlanned) {
    const levels = [...new Set(bundle.runs.flatMap((run) => run.data.testLevels))];
    for (const level of levels) metrics.push({ id: `level-${level}`, split: mainSplit, levels: [level] });
  }
  const specs: Map<string, { leftVariant: StudyVariant; rightVariant: StudyVariant; pairs: SeedPair[] }> = new Map();
  if (study) {
    for (const record of study.inputs.pairsByShard[study.shard.id] ?? []) {
      const leftVariant = registeredVariant(record.left);
      const rightVariant = registeredVariant(record.right);
      const key = `${leftVariant}:${rightVariant}`;
      const spec = specs.get(key) ?? { leftVariant, rightVariant, pairs: [] };
      spec.pairs.push({
        seed: record.seed,
        leftId: record.left,
        rightId: record.right,
        exclusion: record.candidateBeforeRelease
          ? []
          : record.missingOrIneligibleReasons.length
            ? record.missingOrIneligibleReasons
            : ["冻结计划排除该配对"],
      });
      specs.set(key, spec);
    }
  } else if (bundle.comparison.mode !== "standalone") {
    for (const variant of bundle.comparison.variants) {
      if (variant === "D_loop_moe") continue;
      specs.set(variant, { leftVariant: "D_loop_moe", rightVariant: variant, pairs: bundle.comparison.seeds.map((seed) => ({ seed })) });
    }
  }
  const contrasts: Contrast[] = [];
  for (const spec of specs.values()) {
    for (const measurement of metrics) contrasts.push({ ...spec, measurement });
  }
  return contrasts;
}

export function isPrimary(shard: StudyShard | undefined, contrast: Contrast) {
  return (
    shard?.id === studyIndex.primaryShard &&
    contrast.leftVariant === "D_loop_moe" &&
    contrast.rightVariant === "A_dense" &&
    contrast.measurement.id === PRIMARY_MEASUREMENT
  );
}
