import { descend, gradientStep } from "@looplab/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { attempt, ErrorBox, fmt, KV, LabFrame, NumberField } from "./kit";
import { LinePlot } from "./plot";

const DEFAULT = { w: 0.5, b: -0.2, x: 1.5, y: 2, lr: 0.05 };

/** 计算图节点：前向值在上，反向梯度 ∂L/∂· 在下。 */
function Node({ op, v, g, c, area }: { op: string; v: string; g?: string; c: string; area: string }) {
  return (
    <div className="cnode" data-node={area} style={{ "--c": `var(--${c})`, gridArea: area } as React.CSSProperties}>
      <span className="op">{op}</span>
      <span className="v">{v}</span>
      {g && <span className="g">{g}</span>}
    </div>
  );
}

const EDGES: [string, string][] = [
  ["x", "u"],
  ["w", "u"],
  ["u", "yh"],
  ["b", "yh"],
  ["yh", "e"],
  ["y", "e"],
  ["e", "L"],
];

/** 计算图连线：测量节点位置后用 SVG 画线（文字都在 HTML 节点里）。 */
function useEdges() {
  const ref = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<string[]>([]);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const draw = () => {
      const box = el.getBoundingClientRect();
      const at = (id: string) => el.querySelector<HTMLElement>(`[data-node="${id}"]`)?.getBoundingClientRect();
      setPaths(
        EDGES.flatMap(([a, b]) => {
          const ra = at(a);
          const rb = at(b);
          if (!ra || !rb) return [];
          const ax = ra.left + ra.width / 2 - box.left;
          const ay = ra.top + ra.height / 2 - box.top;
          const bx = rb.left + rb.width / 2 - box.left;
          const by = rb.top + rb.height / 2 - box.top;
          return [`M${ax.toFixed(1)},${ay.toFixed(1)} L${bx.toFixed(1)},${by.toFixed(1)}`];
        }),
      );
    };
    draw();
    const ro = new ResizeObserver(draw);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return { ref, paths };
}

export function GradientLab() {
  const edges = useEdges();
  const [p, setP] = useState(DEFAULT);
  const set = (k: keyof typeof DEFAULT) => (v: number) => setP((o) => ({ ...o, [k]: v }));
  const r = useMemo(() => attempt(() => ({ t: gradientStep(p), path: descend(p, 20) })), [p]);
  return (
    <LabFrame id="gradient" onReset={() => setP(DEFAULT)}>
      <div className="lab-grid">
        <div className="lab-controls">
          <NumberField label="权重 w" value={p.w} onChange={set("w")} min={-3} max={3} step={0.05} />
          <NumberField label="偏置 b" value={p.b} onChange={set("b")} min={-3} max={3} step={0.05} />
          <NumberField label="输入 x" value={p.x} onChange={set("x")} min={-3} max={3} step={0.05} />
          <NumberField label="目标 y" value={p.y} onChange={set("y")} min={-3} max={3} step={0.05} />
          <NumberField label="学习率 η" value={p.lr} onChange={set("lr")} min={0} max={1} step={0.01} digits={3} />
        </div>
        <div className="lab-out">
          {!r.ok ? (
            <ErrorBox error={r.error} />
          ) : (
            <>
              <div className="cgraph grad" ref={edges.ref} aria-label="计算图：前向值与反向梯度" role="group">
                <svg className="edges" aria-hidden="true">
                  {edges.paths.map((d) => (
                    <path key={d} d={d} />
                  ))}
                </svg>
                <Node area="x" op="x（输入）" v={fmt(p.x)} c="l0" />
                <Node area="w" op="w（参数）" v={fmt(p.w)} g={`∂L/∂w = ${fmt(r.value.t.dL_dw, 4)}`} c="l6" />
                <Node area="u" op="u = w · x" v={fmt(r.value.t.u, 4)} g={`∂L/∂u = ${fmt(r.value.t.dL_du, 4)}`} c="l1" />
                <Node area="b" op="b（参数）" v={fmt(p.b)} g={`∂L/∂b = ${fmt(r.value.t.dL_db, 4)}`} c="l6" />
                <Node area="yh" op="ŷ = u + b" v={fmt(r.value.t.yHat, 4)} g={`∂L/∂ŷ = ${fmt(r.value.t.dL_dyHat, 4)}`} c="l1" />
                <Node area="y" op="y（目标）" v={fmt(p.y)} c="l0" />
                <Node area="e" op="e = ŷ − y" v={fmt(r.value.t.e, 4)} g={`∂L/∂e = 2e = ${fmt(r.value.t.dL_de, 4)}`} c="l2" />
                <Node area="L" op="L = e²" v={fmt(r.value.t.loss, 4)} g="∂L/∂L = 1" c="l3" />
              </div>
              <Note title="链式法则逐段相乘">
                ∂L/∂w = ∂L/∂e · ∂e/∂ŷ · ∂ŷ/∂u · ∂u/∂w = 2e · 1 · 1 · x = {fmt(r.value.t.dL_dw, 4)}；∂L/∂b = 2e · 1 ={" "}
                {fmt(r.value.t.dL_db, 4)}。
              </Note>
              <KV
                items={[
                  { k: "解析 ∂L/∂w", v: fmt(r.value.t.dL_dw, 6) },
                  { k: "中心差分 ∂L/∂w", v: fmt(r.value.t.numeric.dw, 6) },
                  { k: "一步后 w′", v: fmt(r.value.t.next.w, 4) },
                  { k: "一步后 b′", v: fmt(r.value.t.next.b, 4) },
                  { k: "损失 L → L′", v: `${fmt(r.value.t.loss, 4)} → ${fmt(r.value.t.next.loss, 4)}` },
                ]}
              />
              <LinePlot
                label="连续 20 步梯度下降的损失"
                xLabel="步数"
                yLabel="L"
                log
                series={[{ name: "损失 L", c: "l3", points: r.value.path.map((s, i) => ({ x: i, y: s.loss })) }]}
                height={220}
              />
              {r.value.path.at(-1)!.loss > r.value.path[0]!.loss && (
                <Note tone="warn" title="学习率过大">
                  损失在增大：这一维的曲率是 2(x² + 1)，η 超过 1 / (x² + 1) 时每一步都会越过最低点并振荡发散。
                </Note>
              )}
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
