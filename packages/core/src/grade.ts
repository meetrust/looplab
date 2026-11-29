/**
 * 题目判分：纯函数，与界面无关。
 * 数值、形状、排序、对数尺度估算四种判法，外加首答得分规则与带种子的随机数。
 * 解析失败返回 { ok: false, error }，error 是给学生看的中文说明。
 */

export type Parsed<T> = { ok: true; value: T } | { ok: false; error: string };

const MINUS = /[−–—]/g;

/**
 * 解析学生填写的数：接受千分位逗号与空格、科学计数（1.6e7）、
 * “1.6 × 10^7” / “1.6x10^7” / “1.6·10^7”，以及 Unicode 负号。
 */
export function parseNumber(raw: string): Parsed<number> {
  let s = raw
    .trim()
    .replace(MINUS, "-")
    .replace(/[,，\s_]/g, "");
  if (s === "") return { ok: false, error: "还没有填写数字" };
  const pow = s.match(/^([-+]?\d*\.?\d+)(?:[x×*·]|\\times)10\^?\{?([-+]?\d+)\}?$/i);
  if (pow) s = `${pow[1]}e${pow[2]}`;
  if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s)) return { ok: false, error: `“${raw.trim()}”不是一个数` };
  const v = Number(s);
  if (!Number.isFinite(v)) return { ok: false, error: `“${raw.trim()}”超出了可表示的范围` };
  return { ok: true, value: v };
}

export interface NumericOptions {
  /** 相对误差上限，默认 1e-3 */
  rel?: number;
  /** 绝对误差上限，默认 0；与 rel 取较宽的一个 */
  abs?: number;
  /** 整数题：必须完全相等 */
  integer?: boolean;
}

export type NumericResult = { ok: true; value: number; correct: boolean } | { ok: false; error: string };

export function gradeNumeric(raw: string, expected: number, o: NumericOptions = {}): NumericResult {
  const p = parseNumber(raw);
  if (!p.ok) return p;
  const v = p.value;
  if (o.integer) return { ok: true, value: v, correct: v === expected };
  const tol = Math.max((o.rel ?? 1e-3) * Math.abs(expected), o.abs ?? 0);
  return { ok: true, value: v, correct: Math.abs(v - expected) <= tol };
}

/** 解析形状：接受 “(2, 4, 5, 5)”“[2,4,5,5]”“2 × 4 × 5 × 5”“torch.Size([2, 4])”。 */
export function parseShape(raw: string): Parsed<number[]> {
  const s = raw
    .trim()
    .replace(/^torch\.Size\s*/i, "")
    .replace(/^[([{（【\s]+/, "")
    .replace(/[)\]}）】\s]+$/, "");
  if (s === "") return { ok: false, error: "还没有填写形状" };
  const parts = s
    .split(/\s*[,，×x*]\s*|\s+/i)
    .map((t) => t.trim())
    .filter((t) => t !== "");
  if (parts.length === 0) return { ok: false, error: "还没有填写形状" };
  const dims: number[] = [];
  for (const t of parts) {
    if (!/^\d+$/.test(t)) return { ok: false, error: `“${t}”不是正整数维度` };
    const n = Number(t);
    if (n <= 0) return { ok: false, error: "维度必须是正整数" };
    dims.push(n);
  }
  return { ok: true, value: dims };
}

export const sameShape = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((v, i) => v === b[i]);

export type ShapeResult = { ok: true; value: number[]; correct: boolean; firstMismatch: number } | { ok: false; error: string };

/** 逐维比较；firstMismatch 为第一个不同的维度下标（维数不同时为较短一方的长度），全对为 −1。 */
export function gradeShape(raw: string, expected: readonly number[]): ShapeResult {
  const p = parseShape(raw);
  if (!p.ok) return p;
  const v = p.value;
  let first = -1;
  const n = Math.min(v.length, expected.length);
  for (let i = 0; i < n; i++) {
    if (v[i] !== expected[i]) {
      first = i;
      break;
    }
  }
  if (first === -1 && v.length !== expected.length) first = n;
  return { ok: true, value: v, correct: first === -1, firstMismatch: first };
}

/** 排序题：完全一致才算对；firstWrong 是第一个放错的位置，全对为 −1。 */
export function gradeOrder(order: readonly string[], expected: readonly string[]): { correct: boolean; firstWrong: number } {
  const n = Math.max(order.length, expected.length);
  for (let i = 0; i < n; i++) if (order[i] !== expected[i]) return { correct: false, firstWrong: i };
  return { correct: true, firstWrong: -1 };
}

export interface EstimateOptions {
  /** 在 expected 的这个倍数以内得满分，默认 2 */
  full?: number;
  /** 在这个倍数以内得半分，默认 10 */
  half?: number;
}

export type EstimateResult = { ok: true; value: number; score: 0 | 0.5 | 1; ratio: number } | { ok: false; error: string };

/** 估算题按对数尺度判分：ratio = max(v/e, e/v)。 */
export function gradeEstimate(raw: string, expected: number, o: EstimateOptions = {}): EstimateResult {
  const p = parseNumber(raw);
  if (!p.ok) return p;
  const v = p.value;
  if (v <= 0 || expected <= 0) return { ok: false, error: "估算题要填一个正数" };
  const ratio = Math.max(v / expected, expected / v);
  const score = ratio <= (o.full ?? 2) ? 1 : ratio <= (o.half ?? 10) ? 0.5 : 0;
  return { ok: true, value: v, score, ratio };
}

/** 首次作答的得分系数：不看提示 1，看 1 级 0.7，看 2 级及以上 0.4，看过答案 0。 */
export function hintFactor(hintsUsed: number, revealed = false): number {
  if (revealed) return 0;
  if (hintsUsed <= 0) return 1;
  if (hintsUsed === 1) return 0.7;
  return 0.4;
}

/** mulberry32：32 位种子的可复现伪随机数，返回 [0, 1)。 */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 从数组里按随机数取一个元素。 */
export function pick<T>(rand: () => number, xs: readonly T[]): T {
  return xs[Math.floor(rand() * xs.length)]!;
}
