/**
 * 网络基本件：RMSNorm、SiLU、SwiGLU 专家、RoPE。
 * 线性层约定与 PyTorch nn.Linear 相同：weight 形状为 (out, in)，y = x Wᵀ。
 * 因此列向量写法 W h 中的 W 就是这里的 weight，无需额外转置。
 */
import { type Matrix, matmul, transpose, assertMatrix, ShapeError } from "./tensor.ts";

export const RMS_EPS = 1e-6;

/** RMSNorm(x) = x / sqrt(mean(x²) + ε) ⊙ g，作用于最后一维。 */
export function rmsnorm(x: number[], gain?: number[], eps = RMS_EPS): number[] {
  const ms = x.reduce((a, v) => a + v * v, 0) / x.length;
  const inv = 1 / Math.sqrt(ms + eps);
  return x.map((v, i) => v * inv * (gain ? gain[i]! : 1));
}

export function rmsnormRows(x: Matrix, gain?: number[], eps = RMS_EPS): Matrix {
  return x.map((r) => rmsnorm(r, gain, eps));
}

export function silu(x: number): number {
  return x / (1 + Math.exp(-x));
}

/** x: (N, in)，weight: (out, in) → (N, out)，无 bias（与本项目默认配置一致）。 */
export function linear(x: Matrix, weight: Matrix, bias?: number[]): Matrix {
  const y = matmul(x, transpose(weight), ["x", "Wᵀ"]);
  if (bias) {
    if (bias.length !== y[0]!.length) throw new ShapeError(`bias 长度 ${bias.length} 与输出维度 ${y[0]!.length} 不一致。`);
    return y.map((r) => r.map((v, j) => v + bias[j]!));
  }
  return y;
}

export interface SwiGLUWeights {
  /** (f, d) */
  gate: Matrix;
  /** (f, d) */
  up: Matrix;
  /** (d, f) */
  down: Matrix;
}

/** E(h) = W_d [SiLU(W_g h) ⊙ W_u h]，h: (N, d) → (N, d)。 */
export function swiglu(h: Matrix, w: SwiGLUWeights): Matrix {
  assertMatrix(h, "h");
  const g = linear(h, w.gate);
  const u = linear(h, w.up);
  const a = g.map((row, i) => row.map((v, j) => silu(v) * u[i]![j]!));
  return linear(a, w.down);
}

/**
 * RoPE（RoFormer 原式，相邻两维成对旋转）：
 *   θ_i = base^(−2i/d)，位置 m 处 (x_{2i}, x_{2i+1}) 旋转角度 m·θ_i。
 * x: (N, d)，d 必须为偶数；第 n 行对应位置 offset + n。
 */
export function rope(x: Matrix, base = 10000, offset = 0): Matrix {
  const [n, d] = assertMatrix(x, "x");
  if (d % 2 !== 0) throw new ShapeError(`RoPE 要求维度为偶数，当前 d = ${d}。`);
  const out: Matrix = [];
  for (let p = 0; p < n; p++) {
    const m = p + offset;
    const row = x[p]!;
    const r: number[] = Array.from({ length: d }, () => 0);
    for (let i = 0; i < d / 2; i++) {
      const theta = m * Math.pow(base, (-2 * i) / d);
      const c = Math.cos(theta);
      const s = Math.sin(theta);
      const a = row[2 * i]!;
      const b = row[2 * i + 1]!;
      r[2 * i] = a * c - b * s;
      r[2 * i + 1] = a * s + b * c;
    }
    out.push(r);
  }
  return out;
}
