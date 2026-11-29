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
    const v = c[field] as number;
    if (!Number.isInteger(v) || v < min) issues.push({ field, level: "error", message: `${label}必须是 ≥ ${min} 的整数，当前为 ${v}。` });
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
  if (c.ffn === "moe") {
    posInt("E", "专家数 E ");
    posInt("k", "激活专家数 k ");
    if (c.k > c.E) issues.push({ field: "k", level: "error", message: `k = ${c.k} 大于专家数 E = ${c.E}。` });
    if (c.E === 1) issues.push({ field: "E", level: "warning", message: "E = 1 时 MoE 退化为稠密 FFN 加一个恒为 1 的路由。" });
    if (c.k === 1) {
      issues.push({
        field: "k",
        level: "warning",
        message: "Top-1 若在选择后重新归一化，权重恒为 1，router 得不到 LM 损失的梯度；训练时改用 raw 路由或辅助损失。",
      });
    }
  }
  if (Number.isInteger(c.d) && Number.isInteger(c.heads) && c.heads > 0 && c.d % c.heads !== 0) {
    issues.push({ field: "heads", level: "error", message: `d = ${c.d} 不能被头数 ${c.heads} 整除。` });
  } else if (c.heads > 0 && (c.d / c.heads) % 2 !== 0) {
    issues.push({ field: "heads", level: "error", message: `每头维度 d/h = ${c.d / c.heads} 为奇数，RoPE 需要偶数维成对旋转。` });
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
  return {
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

export function estimateBudget(c: ArchConfig, p: ParamBreakdown = countParams(c)): BudgetEstimate {
  const { d, vocab: V, E, k, f, context: N } = c;
  const perExec = 2 * 4 * d * d + (c.ffn === "moe" ? 2 * d * E + k * 2 * 3 * d * f : 2 * 3 * d * f);
  // 因果注意力：平均每个查询看 (N+1)/2 个键；QKᵀ 与 AV 各 2·d FLOPs / 键
  const attn = 2 * 2 * d * ((N + 1) / 2);
  const gates = c.gate === "learned" ? c.T * 2 * d : 0;
  const forward = p.effectiveDepth * (perExec + attn) + gates + 2 * V * d;
  return {
    forwardFlopsPerToken: forward,
    attentionFlopsPerToken: p.effectiveDepth * attn,
    trainFlopsPerToken: 3 * forward,
    weightBytesFp32: p.total * 4,
    weightBytesBf16: p.total * 2,
    trainStateBytesFp32: p.total * 16,
    kvCacheBytesPerTokenBf16: 2 * d * p.effectiveDepth * 2,
    formula:
      "前向 FLOPs/token ≈ L_eff·[8d² + 2dE + 6kdf + 2d(N+1)] + 2Vd（MoE）；稠密 FFN 时 6kdf + 2dE 换成 6df；训练 ≈ 3× 前向。只计矩阵乘法，不含 Softmax、归一化与逐元素运算。",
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
