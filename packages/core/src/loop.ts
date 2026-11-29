/**
 * 循环（Loop）核心与门控更新。与 python/src/looplab/recurrent.py 同一定义：
 *   Ŝ_{r+1} = R_θ(S_r)                                  同一组核心参数 θ 每轮复用
 *   β_r     = σ(w_rᵀ RMSNorm(S_r) + b_r)                逐 token 标量，独立逐轮参数 (w_r, b_r)
 *   S_{r+1} = S_r + β_r ⊙ (Ŝ_{r+1} − S_r)               β 沿隐藏维度广播
 * β ≡ 0 时 S_T = S_0（核心被跳过）；β ≡ 1 时退化为 S_{r+1} = R_θ(S_r)。
 * 门控是更新步长，不是动态停止：轮数 T 固定。
 *
 * 实验室使用的二维示例：R_θ(s) = tanh(W s + c)，θ = (W ∈ ℝ²ˣ², c ∈ ℝ²)。
 * 这是可复算的教学示例，不代表真实 LLM 的隐空间轨迹。
 */
import { rmsnorm } from "./nn.ts";
import { sigmoid } from "./softmax.ts";

export type Vec2 = [number, number];

export interface Core2D {
  W: [[number, number], [number, number]];
  c: Vec2;
}

export interface GateParams {
  w: Vec2;
  b: number;
}

export type GateMode = { kind: "learned"; perRound: GateParams[] } | { kind: "fixed"; beta: number };

export interface LoopStep {
  r: number;
  S: Vec2;
  candidate: Vec2;
  beta: number;
  next: Vec2;
}

export function applyCore(core: Core2D, s: Vec2): Vec2 {
  const { W, c } = core;
  return [Math.tanh(W[0][0] * s[0] + W[0][1] * s[1] + c[0]), Math.tanh(W[1][0] * s[0] + W[1][1] * s[1] + c[1])];
}

export function gateValue(g: GateParams, s: Vec2): number {
  const n = rmsnorm(s);
  return sigmoid(g.w[0] * n[0]! + g.w[1] * n[1]! + g.b);
}

export function runLoop(core: Core2D, s0: Vec2, T: number, gate: GateMode): LoopStep[] {
  if (!Number.isInteger(T) || T < 1) throw new RangeError("循环轮数 T 必须是正整数。");
  if (gate.kind === "fixed" && !(gate.beta >= 0 && gate.beta <= 1)) throw new RangeError("固定门控 β 必须在 [0, 1] 内。");
  if (gate.kind === "learned" && gate.perRound.length < T) {
    throw new RangeError(`可训练门控需要每轮一组参数：T = ${T}，只提供了 ${gate.perRound.length} 组。`);
  }
  const steps: LoopStep[] = [];
  let S: Vec2 = [s0[0], s0[1]];
  for (let r = 0; r < T; r++) {
    const candidate = applyCore(core, S);
    const beta = gate.kind === "fixed" ? gate.beta : gateValue(gate.perRound[r]!, S);
    const next: Vec2 = [S[0] + beta * (candidate[0] - S[0]), S[1] + beta * (candidate[1] - S[1])];
    steps.push({ r, S, candidate, beta, next });
    S = next;
  }
  return steps;
}

export interface LoopParamCount {
  /** 共享核心参数（与 T 无关） */
  shared: number;
  /** 独立逐轮门控参数 */
  gates: number;
  total: number;
  /** 同深度不共享：每轮一份独立核心 */
  unsharedTotal: number;
  /** 核心执行次数 */
  coreExecutions: number;
}

/** 二维示例的参数计数：核心 W(4) + c(2) = 6；每轮门控 w_r(2) + b_r(1) = 3（RMSNorm 增益固定为 1）。 */
export function countLoopParams(T: number, gate: "learned" | "fixed"): LoopParamCount {
  const shared = 6;
  const gates = gate === "learned" ? 3 * T : 0;
  return { shared, gates, total: shared + gates, unsharedTotal: 6 * T + gates, coreExecutions: T };
}

export interface ScalarChain {
  T: number;
  w: number;
  x: number;
  value: number;
  /** 解析梯度 T w^(T−1) x */
  grad: number;
  /** 每一次使用 w 贡献的梯度（乘积法则），之和等于 grad */
  contributions: number[];
  /** 中心差分数值梯度 */
  numericGrad: number;
}

/** f_w(x) = w x 连续作用 T 次：d(wᵀx)/dw = T w^(T−1) x。默认 T = 3 即 d(w³x)/dw = 3w²x。 */
export function scalarChain(w: number, x: number, T = 3, h = 1e-6): ScalarChain {
  const f = (ww: number) => Math.pow(ww, T) * x;
  const contributions = Array.from({ length: T }, () => Math.pow(w, T - 1) * x);
  return {
    T,
    w,
    x,
    value: f(w),
    grad: T * Math.pow(w, T - 1) * x,
    contributions,
    numericGrad: (f(w + h) - f(w - h)) / (2 * h),
  };
}

/**
 * 标量线性核心的门控循环（课程里的手算示例）：R(s) = a·s，固定 β。
 * 每轮 S_{r+1} = S_r + β(a·S_r − S_r) = (1 + β(a − 1))·S_r，返回 S_0 … S_T（共 T + 1 个值）。
 * 核心照常执行 T 次，β 只改变每一轮的步子。
 */
export function runLinearLoop(a: number, s0: number, T: number, beta: number): number[] {
  if (!Number.isInteger(T) || T < 0) throw new RangeError("循环轮数 T 必须是非负整数。");
  if (!(beta >= 0 && beta <= 1)) throw new RangeError("固定门控 β 必须在 [0, 1] 内。");
  const out = [s0];
  let s = s0;
  for (let r = 0; r < T; r++) {
    const candidate = a * s;
    s = s + beta * (candidate - s);
    out.push(s);
  }
  return out;
}
