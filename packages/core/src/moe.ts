/**
 * Top-K MoE 路由（与 python/src/looplab/router.py、moe.py 同一定义）：
 *   p = softmax(W_r h)          对 E 个专家
 *   A = TopK(p, k)              按概率降序，平局取编号较小者
 *   g_e = p_e / Σ_{j∈A} p_j     renorm 模式（默认，k ≥ 2）
 *   g_e = p_e                   raw 模式（保留原始 Softmax 权重，可训练 Top-1 的替代策略）
 *   MoE(h) = Σ_{e∈A} g_e E_e(h)
 * 负载均衡（Switch Transformer 形式）：
 *   f_e  = 被分配到 e 的 (token, 槽位) 数 / (N·k)
 *   p̄_e = 所有 token 上 p_e 的平均
 *   L_balance = E · Σ_e f_e p̄_e     路由完全均匀时等于 1
 */
import { softmax } from "./softmax.ts";

export type RouteMode = "renorm" | "raw";

export interface TokenRoute {
  probs: number[];
  /** 选中专家编号，按概率降序 */
  experts: number[];
  /** 与 experts 一一对应的组合权重 g */
  weights: number[];
}

export interface RoutingResult {
  tokens: TokenRoute[];
  E: number;
  k: number;
  mode: RouteMode;
  /** dispatch[e] = 分配给专家 e 的 token 下标（稀疏分发表） */
  dispatch: number[][];
  counts: number[];
  f: number[];
  pBar: number[];
  balanceLoss: number;
  /** 稀疏实现中实际执行的专家前向次数 = N·k */
  expertCalls: number;
  /** 全专家稠密实现的专家前向次数 = N·E */
  denseCalls: number;
  warnings: string[];
}

export class RoutingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RoutingError";
  }
}

export function validateRouting(E: number, k: number): void {
  if (!Number.isSafeInteger(E) || E < 1) throw new RoutingError(`专家数 E 必须是正整数且在安全范围内，当前为 ${E}。`);
  if (!Number.isSafeInteger(k) || k < 1) throw new RoutingError(`激活专家数 k 必须是正整数且在安全范围内，当前为 ${k}。`);
  if (k > E) throw new RoutingError(`k = ${k} 大于专家总数 E = ${E}：每个 token 最多只能选 E 个专家。`);
}

/** 稳定的 Top-K：按值降序，值相等时编号小者优先。 */
export function topK(values: number[], k: number): number[] {
  validateRouting(values.length, k);
  if (values.some((v) => !Number.isFinite(v))) throw new RoutingError("Top-K 输入必须为有限数。");
  return values
    .map((v, i) => [v, i] as const)
    .sort((a, b) => (b[0] !== a[0] ? b[0] - a[0] : a[1] - b[1]))
    .slice(0, k)
    .map(([, i]) => i);
}

export function route(logits: number[][], k: number, mode: RouteMode = "renorm"): RoutingResult {
  if (mode !== "renorm" && mode !== "raw") throw new RoutingError("路由模式必须为 renorm 或 raw。");
  if (logits.length === 0) throw new RoutingError("至少需要 1 个 token。");
  const E = logits[0]!.length;
  validateRouting(E, k);
  logits.forEach((row, t) => {
    if (row.length !== E) throw new RoutingError(`第 ${t + 1} 个 token 的路由分数有 ${row.length} 个，应为 E = ${E} 个。`);
    if (row.some((v) => !Number.isFinite(v))) throw new RoutingError(`第 ${t + 1} 个 token 的路由分数含非有限值。`);
  });
  const N = logits.length;
  const dispatch: number[][] = Array.from({ length: E }, () => []);
  const tokens: TokenRoute[] = logits.map((row, t) => {
    const probs = softmax(row);
    const experts = topK(probs, k);
    const mass = experts.reduce((a, e) => a + probs[e]!, 0);
    const weights = experts.map((e) => (mode === "renorm" ? probs[e]! / mass : probs[e]!));
    experts.forEach((e) => dispatch[e]!.push(t));
    return { probs, experts, weights };
  });
  const counts = dispatch.map((d) => d.length);
  const f = counts.map((c) => c / (N * k));
  const pBar = Array.from({ length: E }, (_, e) => tokens.reduce((a, tk) => a + tk.probs[e]!, 0) / N);
  const balanceLoss = E * f.reduce((a, fe, e) => a + fe * pBar[e]!, 0);
  const warnings: string[] = [];
  if (k === 1 && mode === "renorm") {
    warnings.push(
      "Top-1 + 重新归一化：唯一权重恒为 1，语言模型损失无法经由 g 给 router 提供梯度。可训练的 Top-1 应改用 raw 模式（保留原始 Softmax 权重）或附加辅助损失。",
    );
  }
  const idle = counts.flatMap((c, e) => (c === 0 ? [e] : []));
  if (idle.length > 0) warnings.push(`专家 ${idle.map((e) => `E${e}`).join("、")} 在本批次中没有收到任何 token。`);
  return { tokens, E, k, mode, dispatch, counts, f, pBar, balanceLoss, expertCalls: N * k, denseCalls: N * E, warnings };
}

/**
 * 稀疏组合：只对被选中的 (token, expert) 调用 expert(e, t)。
 * 返回输出与实际调用次数，便于和全专家参考实现对照。
 */
export function combine(r: RoutingResult, expert: (e: number, t: number) => number[]): { output: number[][]; calls: number } {
  let calls = 0;
  const out: number[][] = r.tokens.map(() => []);
  // 按专家分发（与 Python 的 index_select / index_add_ 实现结构一致）
  for (let e = 0; e < r.E; e++) {
    for (const t of r.dispatch[e]!) {
      const y = expert(e, t);
      calls++;
      const slot = r.tokens[t]!.experts.indexOf(e);
      const g = r.tokens[t]!.weights[slot]!;
      const acc = out[t]!;
      y.forEach((v, j) => {
        acc[j] = (acc[j] ?? 0) + g * v;
      });
    }
  }
  return { output: out, calls };
}

/** 全专家参考实现：计算所有专家再用 0/g 掩码求和，只用于等价性测试，不是稀疏计算。 */
export function combineDenseReference(r: RoutingResult, expert: (e: number, t: number) => number[]): number[][] {
  return r.tokens.map((tk, t) => {
    let acc: number[] = [];
    for (let e = 0; e < r.E; e++) {
      const y = expert(e, t);
      const slot = tk.experts.indexOf(e);
      const g = slot >= 0 ? tk.weights[slot]! : 0;
      acc = y.map((v, j) => (acc[j] ?? 0) + g * v);
    }
    return acc;
  });
}

export type LoopRouting = "same" | "rotate";

/**
 * 共享核心里的一层 MoE 在 T 轮循环中，一个 token 用到的专家。
 * 合成路由分数（演示用）：same 每轮都偏爱同样的 k 个专家；rotate 每轮偏爱紧接着的 k 个（上界情形）。
 * 每轮的选择由 route() 的 Top-k 给出；distinct 是 T 轮里用到的不同专家数。
 */
export function loopExpertUsage(E: number, k: number, T: number, routing: LoopRouting): { rounds: number[][]; distinct: number } {
  validateRouting(E, k);
  if (!Number.isInteger(T) || T < 1) throw new RoutingError(`循环轮数 T 必须是正整数，当前为 ${T}。`);
  const logits = Array.from({ length: T }, (_, r) => {
    const row = Array.from({ length: E }, () => 0);
    for (let j = 0; j < k; j++) row[(routing === "rotate" ? r * k + j : j) % E] = 2 + (k - j);
    return row;
  });
  const rounds = route(logits, k, "raw").tokens.map((t) => [...t.experts].sort((x, y) => x - y));
  return { rounds, distinct: new Set(rounds.flat()).size };
}
