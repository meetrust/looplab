import { attention, changedRows, type Matrix } from "@looplab/core";
import { useMemo, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { attempt, ErrorBox, HeatKey, KV, LabFrame, MatrixEditor, MatrixView, Toggle } from "./kit";

/** 默认值与 fixtures 无关、便于手算：W_Q = W_K 取前两维，W_V 为单位投影。 */
const DEFAULT = {
  X: [
    [1, 0, 0.5],
    [0, 1, 0.5],
    [1, 1, 0],
    [0.5, -1, 1],
  ] as Matrix,
  WQ: [
    [1, 0],
    [0, 1],
    [0, 0],
  ] as Matrix,
  WK: [
    [1, 0],
    [0, 1],
    [0.5, 0.5],
  ] as Matrix,
  WV: [
    [1, 0],
    [0, 1],
    [1, 1],
  ] as Matrix,
};
const FUTURE: number[] = [4, -3, 2];
const TOK = ["t0", "t1", "t2", "t3"];

export function AttentionLab() {
  const [X, setX] = useState(DEFAULT.X);
  const [WQ, setWQ] = useState(DEFAULT.WQ);
  const [WK, setWK] = useState(DEFAULT.WK);
  const [WV, setWV] = useState(DEFAULT.WV);
  const [causal, setCausal] = useState(true);
  const [future, setFuture] = useState(false);
  const reset = () => {
    setX(DEFAULT.X);
    setWQ(DEFAULT.WQ);
    setWK(DEFAULT.WK);
    setWV(DEFAULT.WV);
    setCausal(true);
    setFuture(false);
  };

  const r = useMemo(
    () =>
      attempt(() => {
        const base = attention(X, { WQ, WK, WV }, causal);
        const X2 = X.map((row, i) => (i === X.length - 1 ? FUTURE.slice(0, row.length) : row.slice()));
        const alt = attention(X2, { WQ, WK, WV }, causal);
        const shown = future ? alt : base;
        const diff = changedRows(base.output, alt.output);
        const maskZero = shown.weights.every((row, i) => row.every((w, j) => !causal || j <= i || w === 0));
        const rowSums = shown.weights.map((row) => row.reduce((a, b) => a + b, 0));
        return { shown, diff, X2, maskZero, rowSums };
      }),
    [X, WQ, WK, WV, causal, future],
  );

  return (
    <LabFrame id="attention" onReset={reset}>
      <div className="lab-grid">
        <div className="lab-controls">
          <MatrixEditor name="X" value={X} onChange={setX} rowLabels={TOK} />
          <div className="mat-row">
            <MatrixEditor name="W_Q" value={WQ} onChange={setWQ} />
            <MatrixEditor name="W_K" value={WK} onChange={setWK} />
            <MatrixEditor name="W_V" value={WV} onChange={setWV} />
          </div>
          <Toggle label="因果掩码 M（j > i 设为 −∞）" checked={causal} onChange={setCausal} />
          <Toggle label={`修改未来 token：t3 ← [${FUTURE.join(", ")}]`} checked={future} onChange={setFuture} />
        </div>
        <div className="lab-out">
          {!r.ok ? (
            <ErrorBox error={r.error} />
          ) : (
            <>
              <div className="mat-row">
                <MatrixView name="Q = X W_Q" value={r.value.shown.Q} rowLabels={TOK} />
                <MatrixView name="K = X W_K" value={r.value.shown.K} rowLabels={TOK} />
                <MatrixView name="V = X W_V" value={r.value.shown.V} rowLabels={TOK} />
              </div>
              <MatrixView
                name="S = Q Kᵀ / √d_k"
                value={r.value.shown.scores}
                rowLabels={TOK}
                colLabels={TOK}
                note={`d_k = ${r.value.shown.dk}`}
              />
              <MatrixView
                name="A = softmax(S + M)"
                value={r.value.shown.weights}
                heat={1}
                masked={(i, j) => causal && j > i}
                rowLabels={TOK}
                colLabels={TOK}
                note="沿最后一维（键位置）归一化"
              />
              <HeatKey label="权重" />
              <MatrixView
                name="O = A V"
                value={r.value.shown.output}
                rowLabels={TOK}
                changedRows={future ? r.value.diff : undefined}
                note={future ? "琥珀描边 = 相比原输入发生变化的行" : undefined}
              />
              <KV
                items={[
                  { k: "掩码位置权重", v: r.value.maskZero ? "严格为 0" : "非零" },
                  { k: "每行权重之和", v: r.value.rowSums.map((s) => s.toFixed(6)).join(" / ") },
                  { k: "修改 t3 后变化的输出行", v: r.value.diff.flatMap((d, i) => (d ? [TOK[i]] : [])).join("、") || "无" },
                ]}
              />
              {causal ? (
                <Note title="因果性">
                  只有 t3 自己那一行会随 t3 的修改而变化：t0–t2 的权重与输出逐元素相同。这就是 Python 测试
                  test_full_model_future_tokens_do_not_change_past_logits 检查的性质。
                </Note>
              ) : (
                <Note tone="warn" title="去掉掩码之后">
                  每个位置都能看到 t3，修改 t3 会改变所有行的输出。训练语言模型时这等于把答案泄露给了输入。
                </Note>
              )}
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
