import { crossEntropy, naiveSoftmax, softmaxTrace } from "@looplab/core";
import { useMemo, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { attempt, Bars, ErrorBox, fmt, IntField, KV, LabFrame, NumberField } from "./kit";

const DEFAULT = { z: [2, 1, 0.1, -1], tau: 1, y: 0 };

export function SoftmaxLab() {
  const [z, setZ] = useState(DEFAULT.z);
  const [tau, setTau] = useState(DEFAULT.tau);
  const [y, setY] = useState(DEFAULT.y);
  const reset = () => {
    setZ(DEFAULT.z);
    setTau(DEFAULT.tau);
    setY(DEFAULT.y);
  };
  const n = z.length;
  const r = useMemo(
    () =>
      attempt(() => ({
        tr: softmaxTrace(z, tau),
        ce: crossEntropy(z, Math.min(y, n - 1), tau),
        naive: naiveSoftmax(z.map((v) => v / tau)),
      })),
    [z, tau, y, n],
  );
  const naiveBroken = r.ok && r.value.naive.some((v) => !Number.isFinite(v));
  return (
    <LabFrame id="softmax" onReset={reset}>
      <div className="lab-grid">
        <div className="lab-controls">
          <IntField label="类别数 V" value={n} min={2} max={6} onChange={(k) => setZ(Array.from({ length: k }, (_, i) => z[i] ?? 0))} />
          {z.map((v, i) => (
            <NumberField
              key={i}
              label={`logit z${i}`}
              value={v}
              min={-10}
              max={10}
              step={0.1}
              onChange={(nv) => setZ(z.map((o, j) => (j === i ? nv : o)))}
            />
          ))}
          <NumberField label="温度 τ" value={tau} min={0.1} max={5} step={0.05} onChange={setTau} />
          <IntField label="正确标签 y" value={Math.min(y, n - 1)} min={0} max={n - 1} onChange={setY} />
          <div className="btn-row">
            <Button size="sm" onClick={() => setZ([1000, 999, -1000])}>
              预设：极端输入 [1000, 999, −1000]
            </Button>
            <Button size="sm" onClick={() => setZ([0, 0, 0, 0])}>
              预设：全部相等
            </Button>
          </div>
        </div>
        <div className="lab-out">
          {!r.ok ? (
            <ErrorBox error={r.error} />
          ) : (
            <>
              <Bars
                label="Softmax 概率"
                items={r.value.tr.probs.map((p, i) => ({
                  name: `类别 ${i}${i === Math.min(y, n - 1) ? "（y）" : ""}`,
                  value: p,
                  mark: i === Math.min(y, n - 1),
                  c: "var(--l3)",
                }))}
              />
              <ScrollRegion className="tbl" label="Softmax 逐步计算表">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">i</th>
                      <th scope="col">z / τ</th>
                      <th scope="col">− max</th>
                      <th scope="col">exp</th>
                      <th scope="col">p</th>
                      <th scope="col">∂CE/∂z</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.value.tr.probs.map((p, i) => (
                      <tr key={i}>
                        <td>{i}</td>
                        <td>{fmt(r.value.tr.scaled[i]!, 4)}</td>
                        <td>{fmt(r.value.tr.shifted[i]!, 4)}</td>
                        <td>{fmt(r.value.tr.exps[i]!, 4)}</td>
                        <td>{fmt(p, 4)}</td>
                        <td>{fmt(r.value.ce.gradLogits[i]!, 4)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ScrollRegion>
              <KV
                items={[
                  { k: "交叉熵 CE", v: fmt(r.value.ce.loss, 5), unit: "nats" },
                  { k: "logsumexp", v: fmt(r.value.ce.logSumExp, 5) },
                  { k: "Σ exp（减最大值后）", v: fmt(r.value.tr.sum, 5) },
                  {
                    k: "梯度之和",
                    v: fmt(
                      r.value.ce.gradLogits.reduce((a, b) => a + b, 0),
                      6,
                    ),
                  },
                  { k: "均匀分布的 CE", v: fmt(Math.log(n), 4), unit: "= log V" },
                ]}
              />
              {naiveBroken ? (
                <Note tone="warn" title="朴素实现已经溢出">
                  直接计算 exp(z) 得到 {r.value.naive.map((v) => fmt(v, 3)).join(", ")}。稳定实现先减去最大值，所有中间量都落在 (0,
                  1]，结果仍是有限值。
                </Note>
              ) : (
                <Note title="为什么先减最大值">
                  softmax(z) = softmax(z − c) 对任意常数 c 成立；取 c = max z 使最大的指数恰为 e⁰ = 1，不会上溢。试试极端输入预设。
                </Note>
              )}
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
