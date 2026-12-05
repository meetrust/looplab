/**
 * 实验数据交换格式（Python 导出 → Web 导入）。
 * 单一来源：本文件的 Zod 定义；`pnpm --filter @looplab/core schema` 导出
 * fixtures/schema/experiment-bundle.schema.json，Python 端用 jsonschema 校验同一份文件。
 * 无法测得的指标写 null，界面显示“未测”，不得填入估计值冒充实测。
 */
import { z } from "zod";
import { validateConfig } from "./params.ts";

export const SCHEMA_VERSION = 1;

const nullableNumber = z.number().finite().nullable();

export const VariantId = z.enum(["A_dense", "B_moe", "C_loop_dense", "D_loop_moe"]);
export type VariantId = z.infer<typeof VariantId>;

export const VARIANT_LABEL: Record<VariantId, string> = {
  A_dense: "A · Dense Transformer",
  B_moe: "B · MoE Transformer",
  C_loop_dense: "C · Loop Dense",
  D_loop_moe: "D · Loop-MoE",
};

export const RunConfig = z
  .object({
    d: z.number().int().positive(),
    heads: z.number().int().positive(),
    vocab: z.number().int().min(2),
    context: z.number().int().positive(),
    prelude: z.number().int().min(0),
    core: z.number().int().positive(),
    coda: z.number().int().min(0),
    T: z.number().int().positive(),
    ffn: z.enum(["moe", "dense"]),
    E: z.number().int().positive(),
    k: z.number().int().positive(),
    f: z.number().int().positive(),
    gate: z.enum(["learned", "fixed"]),
    fixedBeta: z.number().min(0).max(1).nullable(),
    routeMode: z.enum(["renorm", "raw"]),
    tieEmbeddings: z.boolean(),
  })
  .strict()
  .superRefine((config, ctx) => {
    for (const issue of validateConfig({ ...config, fixedBeta: config.fixedBeta ?? undefined })) {
      if (issue.level === "error") ctx.addIssue({ code: "custom", path: [issue.field], message: issue.message });
    }
    if (config.gate === "fixed" && config.fixedBeta === null) {
      ctx.addIssue({ code: "custom", path: ["fixedBeta"], message: "固定门控需要明确的 β。" });
    }
  });

export const Curve = z
  .object({
    step: z.array(z.number().int().min(0)),
    trainLoss: z.array(nullableNumber),
    valLoss: z.array(nullableNumber),
    gradNorm: z.array(nullableNumber),
  })
  .superRefine((c, ctx) => {
    const n = c.step.length;
    for (const key of ["trainLoss", "valLoss", "gradNorm"] as const) {
      if (c[key].length !== n) ctx.addIssue({ code: "custom", path: [key], message: `长度 ${c[key].length} 与 step 的长度 ${n} 不一致` });
    }
  });

export const LengthEval = z.object({
  length: z.number().int().positive(),
  accuracy: z.number().min(0).max(1),
  inDistribution: z.boolean(),
  samples: z.number().int().positive(),
});

export const ExperimentRun = z.object({
  id: z.string().min(1),
  variant: VariantId,
  seed: z.number().int(),
  task: z.string().min(1),
  config: RunConfig,
  params: z.object({
    total: z.number().int().positive(),
    executedPerToken: z.number().int().positive(),
  }),
  budget: z.object({
    trainTokens: z.number().int().min(0),
    trainFlopsEstimate: z.number().min(0),
    flopsFormula: z.string(),
    matchMode: z.enum(["data", "params", "flops"]),
    /** 与组内参照的相对偏差，(x − ref) / ref */
    matchError: nullableNumber,
  }),
  runtime: z.object({
    device: z.string(),
    command: z.string(),
    torchVersion: z.string(),
    durationSec: nullableNumber,
    tokensPerSec: nullableNumber,
  }),
  curves: Curve,
  final: z.object({
    valLoss: nullableNumber,
    valPerplexity: nullableNumber,
    lengthEval: z.array(LengthEval),
  }),
  /** 每个 MoE 层执行（层 × 轮）一行，每行 E 个负载份额 f_e；稠密模型为 null */
  routing: z
    .object({
      layers: z.array(z.string()),
      load: z.array(z.array(z.number().min(0).max(1))),
      balanceLoss: nullableNumber,
    })
    .nullable(),
  /** 每轮门控 β 的均值与 10 桶直方图（[0,1] 等分）；无可训练门控时为 null */
  gates: z
    .object({
      meanBeta: z.array(z.number().min(0).max(1)),
      histogram: z.array(z.array(z.number().int().min(0))),
    })
    .nullable(),
  notes: z.string(),
});
export type ExperimentRun = z.infer<typeof ExperimentRun>;

export const ExperimentBundle = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  generator: z.string(),
  createdAt: z.string(),
  /** true 表示合成演示数据，界面必须醒目标注，不得作为真实跑分 */
  synthetic: z.boolean(),
  scale: z.enum(["smoke", "small", "reference"]),
  description: z.string(),
  runs: z.array(ExperimentRun).min(1),
});
export type ExperimentBundle = z.infer<typeof ExperimentBundle>;

export type ParseResult = { ok: true; data: ExperimentBundle } | { ok: false; errors: string[] };

export function parseExperimentBundle(input: unknown): ParseResult {
  let value = input;
  if (typeof input === "string") {
    try {
      value = JSON.parse(input);
    } catch (e) {
      return { ok: false, errors: [`不是合法的 JSON：${(e as Error).message}`] };
    }
  }
  const r = ExperimentBundle.safeParse(value);
  if (r.success) return { ok: true, data: r.data };
  return {
    ok: false,
    errors: r.error.issues.slice(0, 12).map((i) => `${i.path.length ? i.path.join(".") : "(根)"}：${i.message}`),
  };
}

export function experimentJsonSchema(): unknown {
  return z.toJSONSchema(ExperimentBundle, { target: "draft-2020-12" });
}
