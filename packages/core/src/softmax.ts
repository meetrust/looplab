/**
 * Softmax 与交叉熵。与 python/src/looplab/functional.py 使用同一定义：
 *   softmax(z)_i = exp(z_i - max z) / Σ_j exp(z_j - max z)
 *   CE(z, y)     = logsumexp(z) - z_y = -log softmax(z)_y
 * 稳定实现先减去最大值，因此对 ±1e4 这类极端输入也只产生有限值。
 */

export interface SoftmaxTrace {
  logits: number[];
  temperature: number;
  scaled: number[];
  max: number;
  shifted: number[];
  exps: number[];
  sum: number;
  probs: number[];
}

export function assertVector(z: number[], name = "logits"): void {
  if (z.length === 0) throw new RangeError(`${name} 至少需要 1 个元素。`);
  z.forEach((v, i) => {
    if (Number.isNaN(v)) throw new RangeError(`${name}[${i}] 是 NaN。`);
  });
}

/** 数值稳定 Softmax，返回每一步中间量（实验界面逐步展示）。 */
export function softmaxTrace(logits: number[], temperature = 1): SoftmaxTrace {
  assertVector(logits);
  if (!(temperature > 0) || !Number.isFinite(temperature)) throw new RangeError("温度 τ 必须是正的有限数。");
  const scaled = logits.map((z) => z / temperature);
  const max = Math.max(...scaled);
  // 全为 -∞ 时无定义：明确报错而不是返回 NaN
  if (max === -Infinity) throw new RangeError("所有 logits 都是 −∞，Softmax 无定义。");
  const shifted = scaled.map((z) => z - max);
  const exps = shifted.map((z) => Math.exp(z));
  const sum = exps.reduce((a, b) => a + b, 0);
  const probs = exps.map((e) => e / sum);
  return { logits, temperature, scaled, max, shifted, exps, sum, probs };
}

export function softmax(logits: number[], temperature = 1): number[] {
  return softmaxTrace(logits, temperature).probs;
}

/** 朴素实现：直接 exp，再归一化。仅用于演示上溢 / 下溢。 */
export function naiveSoftmax(logits: number[]): number[] {
  const exps = logits.map((z) => Math.exp(z));
  const sum = exps.reduce((a, b) => a + b, 0);
  return exps.map((e) => e / sum);
}

export function logSumExp(z: number[]): number {
  assertVector(z);
  const m = Math.max(...z);
  if (m === -Infinity) return -Infinity;
  if (m === Infinity) return Infinity;
  return m + Math.log(z.reduce((a, v) => a + Math.exp(v - m), 0));
}

export function logSoftmax(z: number[]): number[] {
  const lse = logSumExp(z);
  return z.map((v) => v - lse);
}

export interface CrossEntropyResult {
  loss: number;
  probs: number[];
  logSumExp: number;
  /** ∂CE/∂z = softmax(z) - onehot(y) */
  gradLogits: number[];
}

export function crossEntropy(logits: number[], label: number, temperature = 1): CrossEntropyResult {
  assertVector(logits);
  if (!Number.isInteger(label) || label < 0 || label >= logits.length) {
    throw new RangeError(`正确标签 y = ${label} 超出范围：应为 0 到 ${logits.length - 1} 之间的整数。`);
  }
  const scaled = logits.map((z) => z / temperature);
  const lse = logSumExp(scaled);
  const loss = lse - scaled[label]!;
  const probs = softmax(logits, temperature);
  // 温度缩放后对原始 logits 的梯度多一个 1/τ 因子
  const gradLogits = probs.map((p, i) => (p - (i === label ? 1 : 0)) / temperature);
  return { loss, probs, logSumExp: lse, gradLogits };
}

export function sigmoid(x: number): number {
  // 分段写法避免 exp 上溢
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}
