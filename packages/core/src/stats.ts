/** 多种子实验的汇总统计。 */

/** 均值与样本标准差（除以 S − 1；只有一个种子时标准差记为 0） */
export function meanStd(xs: readonly number[]): { m: number; s: number } {
  if (xs.length === 0) throw new RangeError("至少需要 1 个数。");
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  const s = xs.length > 1 ? Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / (xs.length - 1)) : 0;
  return { m, s };
}

/** 均值的标准误：种子间标准差 σ 除以 √S。种子数乘 4，标准误才减半。 */
export function standardError(std: number, S: number): number {
  if (!(std >= 0)) throw new RangeError("标准差不能为负。");
  if (!Number.isInteger(S) || S < 1) throw new RangeError("种子数 S 必须是正整数。");
  return std / Math.sqrt(S);
}
