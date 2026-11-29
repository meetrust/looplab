import { attention, changedRows, mulberry32, type RoutingResult, route, runLinearLoop } from "@looplab/core";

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

/**
 * 负载均衡实验：N 个 token、E 个专家、Top-1。m 个 token 路由到专家 1，其余 N − m 个依次轮流分给专家 2…E。
 * 每个 token 给自己选中的专家 pTop 的概率、其余专家平分 1 − pTop（logit 取 log 比值），路由与损失由引擎计算。
 */
export function moeBalance(N: number, E: number, pTop: number, m: number): RoutingResult {
  const lift = Math.log((pTop * (E - 1)) / (1 - pTop));
  const logits = Array.from({ length: N }, (_, t) => {
    const e = t < m ? 0 : 1 + ((t - m) % (E - 1));
    return Array.from({ length: E }, (_, j) => (j === e ? lift : 0));
  });
  return route(logits, 1, "raw");
}

/** 门控循环实验：返回 S_0 … S_T */
export const loopTrajectory = (a: number, s0: number, beta: number, T: number) => runLinearLoop(a, s0, T, beta);

/** 把非负整数写成 Unicode 下标数字（S₃），用于纯文本标签 */
export const sub = (n: number) => String(n).replace(/\d/g, (d) => "₀₁₂₃₄₅₆₇₈₉"[Number(d)]!);
