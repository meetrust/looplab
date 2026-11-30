/**
 * 小规模确定性张量运算（float64，二维为主）。
 * 约定：Matrix 以行主序存储，shape = [rows, cols]；向量以 1×n 行向量表示。
 * 所有形状错误都抛出 ShapeError，message 为可直接展示给学习者的中文说明。
 */

export type Matrix = number[][];
export type Shape = readonly [number, number];

export class ShapeError extends Error {
  readonly kind = "shape" as const;
  constructor(message: string) {
    super(message);
    this.name = "ShapeError";
  }
}

export function shapeOf(a: Matrix): Shape {
  if (a.length === 0) return [0, 0];
  return [a.length, a[0]!.length];
}

export function formatShape(s: Shape): string {
  return `(${s[0]}, ${s[1]})`;
}

/** 任意维数的形状，按 PyTorch 的写法：一维写成 (4,)，标量写成 () */
export function formatDims(s: readonly number[]): string {
  return s.length === 1 ? `(${s[0]},)` : `(${s.join(", ")})`;
}

/** 校验每行长度一致、元素为有限数。 */
export function assertMatrix(a: Matrix, name = "矩阵"): Shape {
  if (!Array.isArray(a) || a.length === 0) throw new ShapeError(`${name}为空：至少需要 1 行 1 列。`);
  const cols = a[0]!.length;
  if (cols === 0) throw new ShapeError(`${name}为空：至少需要 1 行 1 列。`);
  a.forEach((row, i) => {
    if (row.length !== cols) {
      throw new ShapeError(`${name}第 ${i + 1} 行有 ${row.length} 个元素，第 1 行有 ${cols} 个：每行长度必须相同。`);
    }
    row.forEach((v, j) => {
      if (!Number.isFinite(v)) throw new ShapeError(`${name}[${i + 1}, ${j + 1}] 不是有限数值。`);
    });
  });
  return [a.length, cols];
}

export function zeros(rows: number, cols: number): Matrix {
  return Array.from({ length: rows }, () => Array.from({ length: cols }, () => 0));
}

export function clone(a: Matrix): Matrix {
  return a.map((r) => r.slice());
}

export function transpose(a: Matrix): Matrix {
  const [m, n] = shapeOf(a);
  const out = zeros(n, m);
  for (let i = 0; i < m; i++) for (let j = 0; j < n; j++) out[j]![i] = a[i]![j]!;
  return out;
}

/** (m, n) @ (n, p) → (m, p)；内维不一致时抛出 ShapeError。 */
export function matmul(a: Matrix, b: Matrix, names: [string, string] = ["A", "B"]): Matrix {
  const [m, n] = assertMatrix(a, names[0]);
  const [n2, p] = assertMatrix(b, names[1]);
  if (n !== n2) {
    throw new ShapeError(
      `${names[0]} @ ${names[1]} 需要内维相等：${names[0]} 形状 ${formatShape([m, n])} 的列数 ${n} ≠ ${names[1]} 形状 ${formatShape([n2, p])} 的行数 ${n2}。`,
    );
  }
  const out = zeros(m, p);
  for (let i = 0; i < m; i++) {
    for (let k = 0; k < n; k++) {
      const aik = a[i]![k]!;
      if (aik === 0) continue;
      const bk = b[k]!;
      const oi = out[i]!;
      for (let j = 0; j < p; j++) oi[j]! += aik * bk[j]!;
    }
  }
  return out;
}

/**
 * NumPy / PyTorch 广播规则（二维）：从尾部维度对齐，每一维要么相等、要么其中一个为 1。
 * 返回广播后的形状，或抛出 ShapeError。
 */
export function broadcastShape(sa: Shape, sb: Shape): Shape {
  const out: number[] = [];
  for (let d = 0; d < 2; d++) {
    const x = sa[d]!;
    const y = sb[d]!;
    if (x === y || y === 1) out.push(x);
    else if (x === 1) out.push(y);
    else {
      const axis = d === 0 ? "行（第 0 维）" : "列（第 1 维）";
      throw new ShapeError(`无法广播 ${formatShape(sa)} 与 ${formatShape(sb)}：${axis}分别为 ${x} 和 ${y}，既不相等也没有一方为 1。`);
    }
  }
  return [out[0]!, out[1]!];
}

/** 广播时一个对齐维度的情况：a、b 在这一维的大小（缺失为 null）、结果大小与适用的规则。 */
export interface BroadcastAxis {
  a: number | null;
  b: number | null;
  out: number | null;
  /** equal 相等；stretch-a / stretch-b 该方为 1 被扩展；pad-a / pad-b 该方缺这一维（左边补 1）；mismatch 不能广播 */
  rule: "equal" | "stretch-a" | "stretch-b" | "pad-a" | "pad-b" | "mismatch";
}

export interface BroadcastAlignment {
  axes: BroadcastAxis[];
  /** 结果形状；有任何一维不能广播时为 null */
  shape: number[] | null;
  error: string | null;
}

/**
 * 任意维数的广播（NumPy / PyTorch 规则）：从最后一维对齐，维数少的一方在左边补 1；
 * 每一维要么相等、要么其中一方为 1。逐维给出对齐结果，供可视化与判题使用。
 */
export function broadcastAlign(sa: readonly number[], sb: readonly number[]): BroadcastAlignment {
  for (const [name, s] of [
    ["a", sa],
    ["b", sb],
  ] as const) {
    if (s.some((n) => !Number.isInteger(n) || n < 1)) throw new ShapeError(`${name} 的形状 ${formatDims(s)} 必须由正整数组成。`);
  }
  const rank = Math.max(sa.length, sb.length);
  const axes: BroadcastAxis[] = [];
  let error: string | null = null;
  for (let i = 0; i < rank; i++) {
    const a = i - (rank - sa.length) >= 0 ? sa[i - (rank - sa.length)]! : null;
    const b = i - (rank - sb.length) >= 0 ? sb[i - (rank - sb.length)]! : null;
    let axis: BroadcastAxis;
    if (a === null) axis = { a, b, out: b, rule: "pad-a" };
    else if (b === null) axis = { a, b, out: a, rule: "pad-b" };
    else if (a === b) axis = { a, b, out: a, rule: "equal" };
    else if (a === 1) axis = { a, b, out: b, rule: "stretch-a" };
    else if (b === 1) axis = { a, b, out: a, rule: "stretch-b" };
    else {
      axis = { a, b, out: null, rule: "mismatch" };
      error ??= `无法广播 ${formatDims(sa)} 与 ${formatDims(sb)}：从右数第 ${rank - i} 维分别为 ${a} 和 ${b}，既不相等也没有一方为 1。`;
    }
    axes.push(axis);
  }
  return { axes, shape: error ? null : axes.map((x) => x.out!), error };
}

/** 形状的元素个数（空形状即标量，为 1） */
export const numel = (shape: readonly number[]) => shape.reduce((a, n) => a * n, 1);

export function broadcastBinary(a: Matrix, b: Matrix, op: (x: number, y: number) => number): Matrix {
  const sa = assertMatrix(a, "A");
  const sb = assertMatrix(b, "B");
  const [m, n] = broadcastShape(sa, sb);
  const out = zeros(m, n);
  for (let i = 0; i < m; i++) {
    for (let j = 0; j < n; j++) {
      const x = a[sa[0] === 1 ? 0 : i]![sa[1] === 1 ? 0 : j]!;
      const y = b[sb[0] === 1 ? 0 : i]![sb[1] === 1 ? 0 : j]!;
      out[i]![j] = op(x, y);
    }
  }
  return out;
}

export const add = (a: Matrix, b: Matrix) => broadcastBinary(a, b, (x, y) => x + y);
export const sub = (a: Matrix, b: Matrix) => broadcastBinary(a, b, (x, y) => x - y);
export const mul = (a: Matrix, b: Matrix) => broadcastBinary(a, b, (x, y) => x * y);

export function map(a: Matrix, f: (x: number, i: number, j: number) => number): Matrix {
  return a.map((row, i) => row.map((x, j) => f(x, i, j)));
}

export function scale(a: Matrix, s: number): Matrix {
  return map(a, (x) => x * s);
}

/** 解析学习者输入的矩阵：行以换行或分号分隔，元素以空格或逗号分隔。 */
export function parseMatrix(text: string, name = "矩阵"): Matrix {
  const rows = text
    .split(/[\n;]+/)
    .map((r) => r.trim())
    .filter((r) => r.length > 0);
  if (rows.length === 0) throw new ShapeError(`${name}为空：请至少输入一个数。`);
  const m = rows.map((r, i) =>
    r
      .split(/[\s,，]+/)
      .filter((t) => t.length > 0)
      .map((t, j) => {
        const v = Number(t);
        if (!Number.isFinite(v)) throw new ShapeError(`${name}第 ${i + 1} 行第 ${j + 1} 个元素“${t}”不是数字。`);
        return v;
      }),
  );
  assertMatrix(m, name);
  return m;
}

export function formatMatrix(a: Matrix, digits = 3): string {
  return a.map((r) => r.map((x) => formatNumber(x, digits)).join(" ")).join("\n");
}

export function formatNumber(x: number, digits = 3): string {
  if (Number.isNaN(x)) return "NaN";
  if (x === Infinity) return "∞";
  if (x === -Infinity) return "−∞";
  if (x === 0) return "0";
  const ax = Math.abs(x);
  if (ax >= 1e5 || ax < 1e-4 || Number(x.toFixed(digits)) === 0) return x.toExponential(Math.max(1, digits - 1)).replace(/-/g, "−");
  const s = Number(x.toFixed(digits)).toString();
  return s.startsWith("-") ? `−${s.slice(1)}` : s;
}

export function maxAbsDiff(a: Matrix, b: Matrix): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) for (let j = 0; j < a[i]!.length; j++) d = Math.max(d, Math.abs(a[i]![j]! - b[i]![j]!));
  return d;
}
