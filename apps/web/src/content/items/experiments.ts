import { attention, changedRows, mulberry32 } from "@looplab/core";

const D = 4;
const BUMP = [1.5, -2, 1, 0.5];

/**
 * 因果实验：长度 n 的序列，修改第 pos 个 token（从 1 起）后，单头注意力的哪些输出行改变。
 * 输入与投影由固定种子生成，只用来比较“改之前 / 改之后”。
 */
export function causalChangedRows(n: number, pos: number, causal: boolean): boolean[] {
  const r = mulberry32(1000 + n);
  const m = (rows: number, cols: number) => Array.from({ length: rows }, () => Array.from({ length: cols }, () => r() * 2 - 1));
  const X = m(n, D);
  const w = { WQ: m(D, D), WK: m(D, D), WV: m(D, D) };
  const X2 = X.map((row, i) => (i === pos - 1 ? row.map((v, j) => v + BUMP[j]!) : row));
  return changedRows(attention(X, w, causal).output, attention(X2, w, causal).output, 1e-9);
}
