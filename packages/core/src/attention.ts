/**
 * 缩放点积注意力（单头 / 多头），带逐步中间量。
 * 数学写法（行向量批量，X: (N, d)）：
 *   Q = X W_Q, K = X W_K, V = X W_V        W_*: (d, d_k)
 *   S = Q Kᵀ / √d_k + M                    M_ij = 0（j ≤ i）或 −∞（j > i）
 *   A = softmax(S) 沿最后一维（每一行对键位置归一化）
 *   O = A V
 * 被遮罩位置的权重严格为 0：exp(−∞) = 0，不依赖“很大的负数”近似。
 */
import { type Matrix, matmul, transpose, assertMatrix, ShapeError, zeros } from "./tensor.ts";
import { softmax } from "./softmax.ts";

export interface AttentionTrace {
  Q: Matrix;
  K: Matrix;
  V: Matrix;
  /** Q Kᵀ / √d_k，未加掩码 */
  scores: Matrix;
  /** 0 或 −∞ */
  mask: Matrix;
  masked: Matrix;
  weights: Matrix;
  output: Matrix;
  dk: number;
}

export function causalMask(n: number): Matrix {
  return Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (j > i ? -Infinity : 0)));
}

export function attentionFromQKV(Q: Matrix, K: Matrix, V: Matrix, causal = true): AttentionTrace {
  const [nq, dk] = assertMatrix(Q, "Q");
  const [nk, dk2] = assertMatrix(K, "K");
  const [nv] = assertMatrix(V, "V");
  if (dk !== dk2) throw new ShapeError(`Q 与 K 的最后一维必须相同：Q 为 ${dk}，K 为 ${dk2}。`);
  if (nk !== nv) throw new ShapeError(`K 与 V 的序列长度必须相同：K 为 ${nk}，V 为 ${nv}。`);
  if (causal && nq !== nk) throw new ShapeError(`因果自注意力要求 Q 与 K 的序列长度相同：${nq} ≠ ${nk}。`);
  const scale = 1 / Math.sqrt(dk);
  const scores = matmul(Q, transpose(K), ["Q", "Kᵀ"]).map((r) => r.map((v) => v * scale));
  const mask = causal ? causalMask(nq) : zeros(nq, nk);
  const masked = scores.map((r, i) => r.map((v, j) => v + mask[i]![j]!));
  const weights = masked.map((r) => softmax(r));
  const output = matmul(weights, V, ["A", "V"]);
  return { Q, K, V, scores, mask, masked, weights, output, dk };
}

export interface ProjectionWeights {
  WQ: Matrix;
  WK: Matrix;
  WV: Matrix;
}

export function attention(X: Matrix, w: ProjectionWeights, causal = true): AttentionTrace {
  assertMatrix(X, "X");
  const Q = matmul(X, w.WQ, ["X", "W_Q"]);
  const K = matmul(X, w.WK, ["X", "W_K"]);
  const V = matmul(X, w.WV, ["X", "W_V"]);
  return attentionFromQKV(Q, K, V, causal);
}

/**
 * 多头：把 d_model 拆成 h 个 d_head = d/h 的子空间，各自做注意力后拼接（不含输出投影 W_O）。
 * Q/K/V: (N, d)。
 */
export function multiHead(Q: Matrix, K: Matrix, V: Matrix, heads: number, causal = true): { heads: AttentionTrace[]; output: Matrix } {
  const [, d] = assertMatrix(Q, "Q");
  if (!Number.isInteger(heads) || heads < 1) throw new RangeError("头数必须是正整数。");
  if (d % heads !== 0) throw new ShapeError(`隐藏维度 d = ${d} 不能被头数 ${heads} 整除。`);
  const dh = d / heads;
  const slice = (m: Matrix, h: number) => m.map((r) => r.slice(h * dh, (h + 1) * dh));
  const traces = Array.from({ length: heads }, (_, h) => attentionFromQKV(slice(Q, h), slice(K, h), slice(V, h), causal));
  const output = Q.map((_, i) => traces.flatMap((t) => t.output[i]!));
  return { heads: traces, output };
}

/** 修改第 pos 个 token 后，哪些输出行发生了变化（用于因果性演示与测试）。 */
export function changedRows(a: Matrix, b: Matrix, tol = 1e-12): boolean[] {
  return a.map((r, i) => r.some((v, j) => Math.abs(v - b[i]![j]!) > tol));
}
