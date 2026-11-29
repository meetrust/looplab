import { mulberry32 } from "@looplab/core";

export { pick } from "@looplab/core";

export const fmt = (n: number) => n.toLocaleString("en-US");
/** 公式里的千分位：KaTeX 把逗号当标点、后面加空隙，写成 {,} 才是数字分隔 */
export const tex = (n: number) => fmt(n).replace(/,/g, "{,}");
export const tuple = (xs: readonly number[]) => (xs.length === 1 ? `(${xs[0]},)` : `(${xs.join(", ")})`);
/** 科学计数，保留 1 位小数：2.1e9 */
export const sci = (n: number) => n.toExponential(1).replace("e+", "e");
/** 保留 digits 位小数并去掉多余的 0：0.250 → 0.25 */
export const dec = (n: number, digits = 3) => String(Number(n.toFixed(digits)));

/**
 * 可换数字的题目参数：种子 0 返回课程里写明的那一组（canonical）；
 * 其余种子用 draw 抽一组新的，并且不会抽回 canonical，也满足 ok（例如保证各个陷阱答案互不相同）。
 */
export function params<T>(seed: number, canonical: T, draw: (r: () => number) => T, ok: (v: T) => boolean = () => true): T {
  if (seed === 0) return canonical;
  const r = mulberry32(seed);
  const same = JSON.stringify(canonical);
  for (let i = 0; i < 200; i++) {
    const v = draw(r);
    if (JSON.stringify(v) !== same && ok(v)) return v;
  }
  return canonical;
}
