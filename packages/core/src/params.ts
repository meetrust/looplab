/**
 * 架构参数与计算预算。与 python/src/looplab/config.py 的 count_parameters() 同一公式，
 * 默认参考配置在两侧都必须得到 8,396,034（以 PyTorch 实际 count 为准，测试中交叉核对）。
 *
 *   P_attn  = 4d²                    Q / K / V / O，无 bias
 *   P_norm  = 2d                     两处 RMSNorm 增益
 *   P_moe   = 3Edf + dE              E 个 SwiGLU 专家 + router
 *   P_dense = 3df                    稠密 SwiGLU FFN
 *   P_block = P_attn + P_norm + P_ffn
 *   P       = Vd(+Vd 若不共享 LM Head) + (Prelude + Core + Coda)·P_block + T(2d+1)·[可训练门控] + d
 *   L_eff   = Prelude + Core·T + Coda
 */
import type { RouteMode } from "./moe.ts";

export const SCIENCE_CONTRACT = "science-contract-v2";
export const DENSE_MATMUL_ESTIMATOR = "dense-matmul-v2";
export const CAUSAL_MATMUL_ESTIMATOR = "causal-triangular-v2";

export type FfnKind = "moe" | "dense";
export type GateKind = "learned" | "fixed";

export interface ArchConfig {
  d: number;
  heads: number;
  vocab: number;
  context: number;
  prelude: number;
  core: number;
  coda: number;
  T: number;
  ffn: FfnKind;
  E: number;
  k: number;
  /** 专家（或稠密 FFN）中间维度 */
  f: number;
  gate: GateKind;
  fixedBeta?: number;
  routeMode?: RouteMode;
  balanceCoef?: number;
  ropeBase?: number;
  tieEmbeddings: boolean;
}

export const REFERENCE_CONFIG: ArchConfig = {
  d: 256,
  heads: 4,
  vocab: 4096,
  context: 512,
  prelude: 1,
  core: 2,
  coda: 1,
  T: 2,
  ffn: "moe",
  E: 4,
  k: 2,
  f: 512,
  gate: "learned",
  tieEmbeddings: true,
};

export const REFERENCE_TOTAL = 8_396_034;

export interface ConfigIssue {
  field: keyof ArchConfig | "general";
  level: "error" | "warning";
  message: string;
}

export function validateConfig(c: ArchConfig): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const posInt = (field: keyof ArchConfig, label: string, min = 1) => {
    const v = c[field];
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < min) {
      issues.push({ field, level: "error", message: `${label}必须是 ≥ ${min} 的安全整数，当前为 ${String(v)}。` });
    }
  };
  posInt("d", "隐藏维度 d ");
  posInt("heads", "头数 ");
  posInt("vocab", "词表大小 V ", 2);
  posInt("context", "上下文长度 N ");
  posInt("prelude", "Prelude 层数 ", 0);
  posInt("core", "Core 层数 ");
  posInt("coda", "Coda 层数 ", 0);
  posInt("T", "循环轮数 T ");
  posInt("f", "中间维度 f ");
  posInt("E", "专家数 E ");
  posInt("k", "激活专家数 k ");
  if (c.k > c.E) issues.push({ field: "k", level: "error", message: `k = ${c.k} 大于专家数 E = ${c.E}。` });
  if (c.ffn !== "moe" && c.ffn !== "dense") issues.push({ field: "ffn", level: "error", message: "前馈层必须为 moe 或 dense。" });
  if (c.gate !== "learned" && c.gate !== "fixed") issues.push({ field: "gate", level: "error", message: "门控必须为 learned 或 fixed。" });
  if (c.routeMode !== undefined && c.routeMode !== "renorm" && c.routeMode !== "raw") {
    issues.push({ field: "routeMode", level: "error", message: "路由模式必须为 renorm 或 raw。" });
  }
  if (c.fixedBeta !== undefined && (!Number.isFinite(c.fixedBeta) || c.fixedBeta < 0 || c.fixedBeta > 1)) {
    issues.push({ field: "fixedBeta", level: "error", message: "固定 β 必须在 [0, 1] 内。" });
  }
  if (c.balanceCoef !== undefined && (!Number.isFinite(c.balanceCoef) || c.balanceCoef < 0)) {
    issues.push({ field: "balanceCoef", level: "error", message: "负载均衡系数必须为有限非负数。" });
  }
  if (c.ropeBase !== undefined && (!Number.isFinite(c.ropeBase) || c.ropeBase <= 0)) {
    issues.push({ field: "ropeBase", level: "error", message: "RoPE 基数必须为有限正数。" });
  }
  if (typeof c.tieEmbeddings !== "boolean") {
    issues.push({ field: "tieEmbeddings", level: "error", message: "Embedding 与 LM Head 是否共享权重必须为布尔值。" });
  }
  if (c.ffn === "moe") {
    if (c.E === 1) issues.push({ field: "E", level: "warning", message: "E = 1 时 MoE 退化为稠密 FFN 加一个恒为 1 的路由。" });
    if (c.k === 1 && c.routeMode !== "raw") {
      issues.push({
        field: "k",
        level: "warning",
        message: "Top-1 若在选择后重新归一化，权重恒为 1，router 得不到 LM 损失的梯度；训练时改用 raw 路由或辅助损失。",
      });
    }
  }
  if (Number.isSafeInteger(c.d) && c.d > 0 && Number.isSafeInteger(c.heads) && c.heads > 0) {
    if (c.d % c.heads !== 0) {
      issues.push({ field: "heads", level: "error", message: `d = ${c.d} 不能被头数 ${c.heads} 整除。` });
    } else if ((c.d / c.heads) % 2 !== 0) {
      issues.push({ field: "heads", level: "error", message: `每头维度 d/h = ${c.d / c.heads} 为奇数，RoPE 需要偶数维成对旋转。` });
    }
  }
  if (c.T > 8)
    issues.push({ field: "T", level: "warning", message: "轮数越多执行量越大；增加轮数不等价于增加独立权重，也不保证质量提升。" });
  if (c.T === 1 && c.gate === "learned") {
    issues.push({ field: "gate", level: "warning", message: "T = 1 时门控只作用一轮，S₁ = S₀ + β(R(S₀) − S₀)，并没有循环。" });
  }
  return issues;
}

export interface ParamBreakdown {
  embedding: number;
  lmHead: number;
  attentionPerBlock: number;
  normPerBlock: number;
  ffnPerBlock: number;
  routerPerBlock: number;
  block: number;
  independentBlocks: number;
  blocks: number;
  gates: number;
  finalNorm: number;
  total: number;
  /** 有效层执行次数 L_eff */
  effectiveDepth: number;
  /** 同深度（L_eff 个独立 Block）、不共享、无门控的对照模型 */
  unsharedTotal: number;
  /** 每次 Block 执行中被激活的参数（MoE 只计 k 个专家，router 全计） */
  activePerBlockExecution: number;
  /** 一个 token 一次前向按执行次数累计的参数量（共享参数每轮重复计入） */
  executedPerToken: number;
  /** 唯一参数里，一次前向最多可能被激活的部分（不同轮可能选不同专家，上界） */
  uniqueActiveUpperBound: number;
}

export function countParams(c: ArchConfig): ParamBreakdown {
  const errors = validateConfig(c).filter((i) => i.level === "error");
  if (errors.length) throw new RangeError(errors.map((i) => i.message).join(" "));
  const { d, E, k, f, vocab: V } = c;
  const attentionPerBlock = 4 * d * d;
  const normPerBlock = 2 * d;
  const routerPerBlock = c.ffn === "moe" ? d * E : 0;
  const ffnPerBlock = c.ffn === "moe" ? 3 * E * d * f : 3 * d * f;
  const block = attentionPerBlock + normPerBlock + ffnPerBlock + routerPerBlock;
  const independentBlocks = c.prelude + c.core + c.coda;
  const blocks = independentBlocks * block;
  const embedding = V * d;
  const lmHead = c.tieEmbeddings ? 0 : V * d;
  const gates = c.gate === "learned" ? c.T * (2 * d + 1) : 0;
  const finalNorm = d;
  const total = embedding + lmHead + blocks + gates + finalNorm;
  const effectiveDepth = c.prelude + c.core * c.T + c.coda;
  const unsharedTotal = embedding + lmHead + effectiveDepth * block + finalNorm;
  const activeFfn = c.ffn === "moe" ? 3 * k * d * f : 3 * d * f;
  const activePerBlockExecution = attentionPerBlock + normPerBlock + activeFfn + routerPerBlock;
  const executedPerToken = effectiveDepth * activePerBlockExecution + gates + finalNorm + V * d;
  // 共享核心的每一层在 T 轮中最多激活 min(T·k, E) 个不同专家
  const coreExperts = c.ffn === "moe" ? Math.min(c.T * k, E) : 1;
  const uniqueFfn = (n: number) => (c.ffn === "moe" ? 3 * n * d * f : 3 * d * f);
  const uniqueBlock = (n: number) => attentionPerBlock + normPerBlock + routerPerBlock + uniqueFfn(n);
  const uniqueActiveUpperBound =
    embedding +
    lmHead +
    (c.prelude + c.coda) * uniqueBlock(c.ffn === "moe" ? k : 1) +
    c.core * uniqueBlock(coreExperts) +
    gates +
    finalNorm;
  const result = {
    embedding,
    lmHead,
    attentionPerBlock,
    normPerBlock,
    ffnPerBlock,
    routerPerBlock,
    block,
    independentBlocks,
    blocks,
    gates,
    finalNorm,
    total,
    effectiveDepth,
    unsharedTotal,
    activePerBlockExecution,
    executedPerToken,
    uniqueActiveUpperBound,
  };
  assertSafeIntegers(Object.values(result));
  return result;
}

function assertSafeIntegers(values: number[]): void {
  if (!values.every(Number.isSafeInteger)) throw new RangeError("参数、容量或算量超出了安全整数范围。");
}

/** 矩阵乘法估算，1 MAC = 2 FLOPs，训练估算约为前向的 3 倍。 */
export function estimateMatmulBudget(c: ArchConfig, actualN: number, batchSize = 1) {
  const { d, vocab: V, E, k, f } = c;
  const p = countParams(c);
  if (!Number.isSafeInteger(actualN) || actualN < 1 || actualN > c.context) {
    throw new RangeError(`本次输入长度 N 必须为 [1, ${c.context}] 内的整数。`);
  }
  if (!Number.isSafeInteger(batchSize) || batchSize < 1) throw new RangeError("实际批大小 B 必须为正安全整数。");
  const linearFlopsPerBlockPerPosition = 8 * d * d + (c.ffn === "moe" ? 2 * d * E + 6 * k * d * f : 6 * d * f);
  const denseAttentionFlopsPerBlockPerPosition = 4 * d * actualN;
  const idealCausalAttentionFlopsPerBlockPerPosition = 2 * d * (actualN + 1);
  const learnedGateMatmulFlopsPerPosition = c.gate === "learned" ? 2 * d * c.T : 0;
  const headMatmulFlopsPerPosition = 2 * V * d;
  const forward = (attention: number) =>
    p.effectiveDepth * (linearFlopsPerBlockPerPosition + attention) + learnedGateMatmulFlopsPerPosition + headMatmulFlopsPerPosition;
  const forwardDenseMatmulFlopsPerPosition = forward(denseAttentionFlopsPerBlockPerPosition);
  const forwardIdealCausalMatmulFlopsPerPosition = forward(idealCausalAttentionFlopsPerBlockPerPosition);
  const trainDenseMatmulFlopsPerPositionEstimate = 3 * forwardDenseMatmulFlopsPerPosition;
  const trainIdealCausalMatmulFlopsPerPositionEstimate = 3 * forwardIdealCausalMatmulFlopsPerPosition;
  const processedPositions = batchSize * actualN;
  const result = {
    actualN,
    batchSize,
    processedPositions,
    effectiveDepth: p.effectiveDepth,
    independentBlocks: p.independentBlocks,
    blockParams: p.block,
    totalParams: p.total,
    linearFlopsPerBlockPerPosition,
    denseAttentionFlopsPerBlockPerPosition,
    idealCausalAttentionFlopsPerBlockPerPosition,
    learnedGateMatmulFlopsPerPosition,
    headMatmulFlopsPerPosition,
    forwardDenseMatmulFlopsPerPosition,
    forwardIdealCausalMatmulFlopsPerPosition,
    trainDenseMatmulFlopsPerPositionEstimate,
    trainIdealCausalMatmulFlopsPerPositionEstimate,
    trainDenseStepEstimate: trainDenseMatmulFlopsPerPositionEstimate * processedPositions,
    trainIdealCausalStepEstimate: trainIdealCausalMatmulFlopsPerPositionEstimate * processedPositions,
    weightBytesFp32: p.total * 4,
    weightBytesBf16: p.total * 2,
    trainStateBytesFp32: p.total * 16,
    kvCacheBytesPerPositionBf16: 4 * d * p.effectiveDepth,
  };
  assertSafeIntegers(Object.values(result));
  return result;
}

export interface BudgetEstimate {
  /** 每 token 前向 FLOPs（矩阵乘法，1 MAC = 2 FLOPs） */
  forwardFlopsPerToken: number;
  /** 其中注意力打分与 AV 部分，随上下文长度线性增长 */
  attentionFlopsPerToken: number;
  /** 训练 ≈ 3 × 前向（反向约为前向的 2 倍） */
  trainFlopsPerToken: number;
  weightBytesFp32: number;
  weightBytesBf16: number;
  /** fp32 参数 + 梯度 + Adam 两个矩：16 字节 / 参数，不含激活 */
  trainStateBytesFp32: number;
  /** 每个 token 的 KV Cache（每次 Block 执行各存一份 K、V）；字节数按 bf16 */
  kvCacheBytesPerTokenBf16: number;
  formula: string;
}

/** 兼容旧调用：按配置最大长度返回理想因果估算。新预算传实际 N 给 estimateMatmulBudget。 */
export function estimateBudget(c: ArchConfig, p: ParamBreakdown = countParams(c)): BudgetEstimate {
  const b = estimateMatmulBudget(c, c.context);
  return {
    forwardFlopsPerToken: b.forwardIdealCausalMatmulFlopsPerPosition,
    attentionFlopsPerToken: p.effectiveDepth * b.idealCausalAttentionFlopsPerBlockPerPosition,
    trainFlopsPerToken: b.trainIdealCausalMatmulFlopsPerPositionEstimate,
    weightBytesFp32: b.weightBytesFp32,
    weightBytesBf16: b.weightBytesBf16,
    trainStateBytesFp32: b.trainStateBytesFp32,
    kvCacheBytesPerTokenBf16: b.kvCacheBytesPerPositionBf16,
    formula:
      "理想因果估算：前向 FLOPs/处理位置 ≈ L_eff·[8d² + 2dE + 6kdf + 2d(N+1)] + 2dT·I_learned + 2Vd；稠密 FFN 用 6df 替换 2dE + 6kdf。训练估算 ≈ 3× 前向，仅计矩阵乘法。",
  };
}

export function formatCount(n: number): string {
  if (n >= 1e9) return `${(n / 1e9).toFixed(3)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(3)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(1)}K`;
  return String(n);
}

export function formatBytes(n: number): string {
  if (n >= 1024 ** 3) return `${(n / 1024 ** 3).toFixed(2)} GiB`;
  if (n >= 1024 ** 2) return `${(n / 1024 ** 2).toFixed(2)} MiB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} KiB`;
  return `${n} B`;
}
