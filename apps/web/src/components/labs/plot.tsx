/**
 * 原生折线图：SVG 只画线（non-scaling-stroke，按百分比坐标），刻度与标签都在 HTML 里，
 * 数据同时以表格形式提供给读屏（Tight Surface 原则 9）。
 */
import { formatNumber } from "@looplab/core";
import { useId } from "react";
import { FigKey, type DataColor } from "@/components/ts/primitives";

export interface Series {
  name: string;
  c: DataColor;
  dashed?: boolean;
  points: { x: number; y: number | null }[];
}

function niceTicks(min: number, max: number, n = 4): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max)) return [];
  if (min === max) return [min];
  const step = (max - min) / n;
  return Array.from({ length: n + 1 }, (_, i) => min + i * step);
}

export function LinePlot({
  series,
  xLabel,
  yLabel,
  label,
  height = 260,
  yMin,
  yMax,
  log,
}: {
  series: Series[];
  xLabel: string;
  yLabel: string;
  label: string;
  height?: number;
  yMin?: number;
  yMax?: number;
  log?: boolean;
}) {
  const tid = useId();
  const tr = (v: number) => (log ? Math.log10(Math.max(v, 1e-12)) : v);
  const xs = series.flatMap((s) => s.points.map((p) => p.x));
  const ys = series.flatMap((s) => s.points.flatMap((p) => (p.y === null || !Number.isFinite(p.y) ? [] : [tr(p.y)])));
  const x0 = Math.min(...xs);
  const x1 = Math.max(...xs);
  const y0 = yMin !== undefined ? tr(yMin) : Math.min(...ys);
  const y1 = yMax !== undefined ? tr(yMax) : Math.max(...ys);
  const pad = (y1 - y0) * 0.06 || 1;
  const lo = y0 - pad;
  const hi = y1 + pad;
  const px = (x: number) => (x1 === x0 ? 0.5 : (x - x0) / (x1 - x0));
  const py = (y: number) => 1 - (tr(y) - lo) / (hi - lo);
  const L = 0.07;
  const R = 0.98;
  const T = 0.04;
  const B = 0.88;
  const sx = (x: number) => L + px(x) * (R - L);
  const sy = (y: number) => T + py(y) * (B - T);
  const path = (s: Series) => {
    let d = "";
    let pen = false;
    for (const p of s.points) {
      if (p.y === null || !Number.isFinite(p.y)) {
        pen = false;
        continue;
      }
      d += `${pen ? "L" : "M"}${(sx(p.x) * 1000).toFixed(1)},${(sy(p.y) * 1000).toFixed(1)}`;
      pen = true;
    }
    return d;
  };
  const yTicks = log
    ? Array.from({ length: Math.floor(hi) - Math.ceil(lo) + 1 }, (_, i) => Math.ceil(lo) + i).filter(
        (_, i, a) => a.length <= 6 || i % Math.ceil(a.length / 5) === 0,
      )
    : niceTicks(lo, hi);
  const xTicks = niceTicks(x0, x1);
  return (
    <div className="stack">
      <div
        className="plot line"
        style={{ height }}
        role="img"
        aria-label={`${label}：${series.map((s) => s.name).join("、")}，横轴 ${xLabel}，纵轴 ${yLabel}`}
      >
        <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
          {yTicks.map((t) => (
            <line
              key={t}
              className="grid-ln"
              x1={L * 1000}
              x2={R * 1000}
              y1={(T + (1 - (t - lo) / (hi - lo)) * (B - T)) * 1000}
              y2={(T + (1 - (t - lo) / (hi - lo)) * (B - T)) * 1000}
            />
          ))}
          {series.map((s) => (
            <path
              key={s.name}
              className={`series ${s.dashed ? "dash" : ""}`}
              style={{ "--c": `var(--${s.c})` } as React.CSSProperties}
              d={path(s)}
            />
          ))}
        </svg>
        {yTicks.map((t) => (
          <span key={t} className="tick y" style={{ top: `${(T + (1 - (t - lo) / (hi - lo)) * (B - T)) * 100}%` }}>
            {log ? `1e${t < 0 ? "−" : ""}${Math.abs(t)}` : formatNumber(t, 2)}
          </span>
        ))}
        {xTicks.map((t) => (
          <span key={t} className="tick x" style={{ left: `${(L + px(t) * (R - L)) * 100}%` }}>
            {formatNumber(t, 0)}
          </span>
        ))}
        <span className="axis-name" style={{ right: 8, top: 6 }}>
          {yLabel}
          {log ? "（对数）" : ""}
        </span>
      </div>
      <FigKey items={series.map((s) => ({ name: s.name + (s.dashed ? "（虚线）" : ""), c: s.c }))} />
      <details>
        <summary className="dim" style={{ fontSize: "var(--fs-xs)", cursor: "pointer" }} id={tid}>
          以表格查看数据
        </summary>
        <div className="tbl" style={{ marginTop: 8 }}>
          <table aria-labelledby={tid}>
            <thead>
              <tr>
                <th scope="col">{xLabel}</th>
                {series.map((s) => (
                  <th key={s.name} scope="col">
                    {s.name}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...new Set(xs)]
                .sort((a, b) => a - b)
                .filter((_, i, arr) => arr.length <= 24 || i % Math.ceil(arr.length / 24) === 0 || i === arr.length - 1)
                .map((x) => (
                  <tr key={x}>
                    <td>{x}</td>
                    {series.map((s) => {
                      const p = s.points.find((q) => q.x === x);
                      return <td key={s.name}>{p && p.y !== null ? formatNumber(p.y, 4) : "—"}</td>;
                    })}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}
