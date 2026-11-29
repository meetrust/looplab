import { type Core2D, countLoopParams, type GateParams, type Matrix, runLoop, scalarChain, type Vec2 } from "@looplab/core";
import { useMemo, useState } from "react";
import { Inline } from "@/components/ts/inline";
import { Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { attempt, Bars, ErrorBox, fmt, IntField, KV, LabFrame, MatrixEditor, NumberField } from "./kit";

const DEFAULT_CORE: Core2D = {
  W: [
    [0.9, -0.6],
    [0.7, 0.8],
  ],
  c: [0.1, -0.2],
};
const DEFAULT_S0: Vec2 = [0.5, -0.4];
const DEFAULT_GATES: Matrix = Array.from({ length: 8 }, (_, r) => [
  Number((1.2 - 0.3 * r).toFixed(2)),
  Number((-0.5 + 0.2 * r).toFixed(2)),
  Number((0.3 - 0.1 * r).toFixed(2)),
]);

/** 二维轨迹：SVG 只画线，点与标签在 HTML 中按百分比定位。坐标范围固定为 [−1.2, 1.2]²（tanh 输出在 (−1, 1) 内）。 */
function Trajectory({ points, candidates }: { points: Vec2[]; candidates: Vec2[] }) {
  const R = 1.2;
  const px = (v: number) => Number(((v + R) / (2 * R)).toFixed(4));
  const py = (v: number) => Number((1 - (v + R) / (2 * R)).toFixed(4));
  const d = points.map((p, i) => `${i ? "L" : "M"}${(px(p[0]) * 1000).toFixed(1)},${(py(p[1]) * 1000).toFixed(1)}`).join("");
  return (
    <div
      className="plot"
      role="img"
      aria-label={`状态轨迹：${points.map((p, i) => `S${i} = (${fmt(p[0], 3)}, ${fmt(p[1], 3)})`).join("；")}`}
    >
      <svg viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">
        {[-1, -0.5, 0.5, 1].map((t) => (
          <g key={t}>
            <line className="grid-ln" x1={px(t) * 1000} x2={px(t) * 1000} y1={0} y2={1000} />
            <line className="grid-ln" y1={py(t) * 1000} y2={py(t) * 1000} x1={0} x2={1000} />
          </g>
        ))}
        <line className="axis" x1={px(0) * 1000} x2={px(0) * 1000} y1={0} y2={1000} />
        <line className="axis" y1={py(0) * 1000} y2={py(0) * 1000} x1={0} x2={1000} />
        {candidates.map((c, i) => (
          <line
            key={i}
            className="cand"
            x1={px(points[i]![0]) * 1000}
            y1={py(points[i]![1]) * 1000}
            x2={px(c[0]) * 1000}
            y2={py(c[1]) * 1000}
          />
        ))}
        <path className="traj" d={d} />
      </svg>
      {candidates.map((c, i) => (
        <span key={`c${i}`} className="pt hollow" style={{ "--x": px(c[0]), "--y": py(c[1]), "--c": "var(--l2)" } as React.CSSProperties} />
      ))}
      {points.map((p, i) => (
        <span key={`p${i}`} className="pt" style={{ "--x": px(p[0]), "--y": py(p[1]) } as React.CSSProperties} />
      ))}
      {points.map((p, i) => (
        <span key={`l${i}`} className="lbl" style={{ "--x": px(p[0]), "--y": py(p[1]) } as React.CSSProperties}>
          S{i}
        </span>
      ))}
      {[-1, 1].map((t) => (
        <span key={`tx${t}`} className="tick x" style={{ left: `${px(t) * 100}%` }}>
          {t}
        </span>
      ))}
      {[-1, 1].map((t) => (
        <span key={`ty${t}`} className="tick y" style={{ top: `${py(t) * 100}%` }}>
          {t}
        </span>
      ))}
      <span className="axis-name" style={{ right: 8, top: 6 }}>
        横轴 s₁ · 纵轴 s₂
      </span>
    </div>
  );
}

/** 表头里的公式：KaTeX 的 HTML 对读屏隐藏，另给一份可读文本（axe 要求表头有可辨识文字）。 */
function MathTh({ tex, say }: { tex: string; say: string }) {
  return (
    <>
      <span aria-hidden="true">
        <Inline text={tex} />
      </span>
      <span className="sr-only">{say}</span>
    </>
  );
}

export function LoopLab() {
  const [W, setW] = useState<Matrix>(DEFAULT_CORE.W);
  const [c, setC] = useState<Matrix>([DEFAULT_CORE.c]);
  const [s0, setS0] = useState<Matrix>([DEFAULT_S0]);
  const [T, setT] = useState(3);
  const [gateKind, setGateKind] = useState<"learned" | "fixed">("learned");
  const [beta, setBeta] = useState(0.5);
  const [gates, setGates] = useState<Matrix>(DEFAULT_GATES);
  const [cw, setCw] = useState(1.3);
  const [cx, setCx] = useState(0.7);
  const reset = () => {
    setW(DEFAULT_CORE.W);
    setC([DEFAULT_CORE.c]);
    setS0([DEFAULT_S0]);
    setT(3);
    setGateKind("learned");
    setBeta(0.5);
    setGates(DEFAULT_GATES);
    setCw(1.3);
    setCx(0.7);
  };
  const r = useMemo(
    () =>
      attempt(() => {
        const core: Core2D = {
          W: [
            [W[0]![0]!, W[0]![1]!],
            [W[1]![0]!, W[1]![1]!],
          ],
          c: [c[0]![0]!, c[0]![1]!],
        };
        const perRound: GateParams[] = gates.map((g) => ({ w: [g[0]!, g[1]!], b: g[2]! }));
        const steps = runLoop(
          core,
          [s0[0]![0]!, s0[0]![1]!],
          T,
          gateKind === "fixed" ? { kind: "fixed", beta } : { kind: "learned", perRound },
        );
        return { steps, params: countLoopParams(T, gateKind) };
      }),
    [W, c, s0, T, gateKind, beta, gates],
  );
  const chain = scalarChain(cw, cx, T);

  return (
    <LabFrame id="loop" onReset={reset}>
      <div className="lab-grid">
        <div className="lab-controls">
          <MatrixEditor name="核心 W（2 × 2，共享）" value={W} onChange={setW} />
          <MatrixEditor name="核心 c（共享）" value={c} onChange={setC} />
          <MatrixEditor name="初始状态 S₀" value={s0} onChange={setS0} />
          <IntField label="循环轮数 T" value={T} min={1} max={8} onChange={setT} />
          <div className="field">
            <span className="cn-label" id="loop-gate">
              门控
            </span>
            <Tabs value={gateKind} onValueChange={(v) => setGateKind(v as "learned" | "fixed")}>
              <TabsList aria-labelledby="loop-gate" size="sm">
                <TabsTrigger value="learned">独立逐轮门控</TabsTrigger>
                <TabsTrigger value="fixed">固定 β</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {gateKind === "fixed" ? (
            <>
              <NumberField
                label="β（所有轮相同）"
                value={beta}
                min={0}
                max={1}
                step={0.01}
                onChange={(v) => setBeta(Math.min(1, Math.max(0, v)))}
              />
              <div className="btn-row">
                <Button size="sm" onClick={() => setBeta(0)}>
                  边界 β = 0
                </Button>
                <Button size="sm" onClick={() => setBeta(1)}>
                  边界 β = 1
                </Button>
              </div>
            </>
          ) : (
            <MatrixEditor
              name="每轮门控 (w₁, w₂, b)"
              value={gates.slice(0, T)}
              onChange={(m) => setGates([...m, ...gates.slice(T)])}
              rowLabels={Array.from({ length: T }, (_, i) => `r${i}`)}
              colLabels={["w₁", "w₂", "b"]}
            />
          )}
        </div>
        <div className="lab-out">
          {!r.ok ? (
            <ErrorBox error={r.error} />
          ) : (
            <>
              <Trajectory
                points={[r.value.steps[0]!.S, ...r.value.steps.map((s) => s.next)]}
                candidates={r.value.steps.map((s) => s.candidate)}
              />
              <p className="faint" style={{ margin: 0, fontSize: "var(--fs-2xs)" }}>
                <Inline text="实心点 = 更新后的状态 $S_r$；空心点与虚线 = 核心给出的候选 $\hat S_{r+1}$。这是可复算的二维教学示例，不代表真实 LLM 的隐空间轨迹。" />
              </p>
              <ScrollRegion className="tbl" label="逐轮状态表">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">轮 r</th>
                      <th scope="col">
                        <MathTh tex="$S_r$" say="第 r 轮的状态 S" />
                      </th>
                      <th scope="col">
                        <MathTh tex="$\hat S_{r+1}=\tanh(W S_r + c)$" say="候选状态 Ŝ = tanh(W·S + c)" />
                      </th>
                      <th scope="col">
                        <MathTh tex="$\beta_r$" say="第 r 轮门控 β" />
                      </th>
                      <th scope="col">
                        <MathTh tex="$S_{r+1}$" say="第 r+1 轮的状态 S" />
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.value.steps.map((s) => (
                      <tr key={s.r}>
                        <td>{s.r}</td>
                        <td>
                          ({fmt(s.S[0], 3)}, {fmt(s.S[1], 3)})
                        </td>
                        <td>
                          ({fmt(s.candidate[0], 3)}, {fmt(s.candidate[1], 3)})
                        </td>
                        <td>{fmt(s.beta, 3)}</td>
                        <td>
                          ({fmt(s.next[0], 3)}, {fmt(s.next[1], 3)})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
              <KV
                items={[
                  { k: "共享核心参数", v: r.value.params.shared, unit: "与 T 无关" },
                  { k: "门控参数", v: r.value.params.gates, unit: gateKind === "learned" ? "= 3T" : "固定 β 无参数" },
                  { k: "核心执行次数", v: r.value.params.coreExecutions, unit: "= T" },
                  { k: "同深度不共享", v: r.value.params.unsharedTotal, unit: "= 6T + 门控" },
                ]}
              />
              {gateKind === "fixed" && beta === 0 && (
                <Note title="β = 0">
                  <Inline text="每轮 $S_{r+1}=S_r$，核心的候选被完全忽略，T 轮后状态等于 $S_0$。" />
                </Note>
              )}
              {gateKind === "fixed" && beta === 1 && (
                <Note title="β = 1">
                  <Inline text="每轮 $S_{r+1}=\hat S_{r+1}$，等于把核心直接迭代 T 次，没有门控。" />
                </Note>
              )}
            </>
          )}
          <div className="card" style={{ padding: "var(--sp-4)" }}>
            <p className="card-title">
              <Inline text="共享参数的梯度：$f_w(x)=w\cdot x$ 连续作用 T 次" />
            </p>
            <div className="grid two" style={{ gap: "var(--sp-3)" }}>
              <NumberField label="w" value={cw} min={-2} max={2} step={0.05} onChange={setCw} />
              <NumberField label="x" value={cx} min={-2} max={2} step={0.05} onChange={setCx} />
            </div>
            <Bars
              label="每次使用 w 贡献的梯度"
              items={chain.contributions.map((g, i) => ({
                name: `第 ${i + 1} 次`,
                value: Math.abs(g),
                display: fmt(g, 4),
                c: "var(--l7)",
              }))}
              max={Math.max(1e-9, ...chain.contributions.map(Math.abs))}
            />
            <KV
              items={[
                { k: `w^${T} x`, v: fmt(chain.value, 5) },
                { k: `解析 ${T}w^${T - 1}x`, v: fmt(chain.grad, 6) },
                {
                  k: "贡献之和",
                  v: fmt(
                    chain.contributions.reduce((a, b) => a + b, 0),
                    6,
                  ),
                },
                { k: "中心差分", v: fmt(chain.numericGrad, 6) },
              ]}
            />
            <p>
              同一个 w 被用了 {T} 次，每次贡献 w^{T - 1}·x；PyTorch 把这些贡献累加到同一个 .grad 上。T = 3 时就是 d(w³x)/dw = 3w²x。
            </p>
          </div>
        </div>
      </div>
    </LabFrame>
  );
}
