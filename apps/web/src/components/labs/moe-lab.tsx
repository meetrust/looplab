import { combine, combineDenseReference, type Matrix, type RouteMode, route } from "@looplab/core";
import { LayoutGroup, motion } from "motion/react";
import { useMemo, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useMotionTokens } from "@/lib/motion-tokens";
import { attempt, Bars, ErrorBox, fmt, IntField, KV, LabFrame, MatrixEditor, MatrixView } from "./kit";

const TOK = ["t0", "t1", "t2", "t3", "t4"];
const COLORS = ["l1", "l2", "l3", "l4", "l5", "l6", "l7", "l0"];
const DEFAULT_LOGITS: Matrix = [
  [2.0, 1.0, 0.1, -1.0],
  [0.0, 0.5, 3.0, 0.2],
  [1.2, 1.1, -0.5, 0.0],
  [-0.3, 2.2, 0.4, 1.9],
  [0.8, 0.7, 0.6, 0.9],
];
/** 简化专家：专家 e 对任何 token 都输出固定二维向量 o_e，便于手算加权组合。 */
const DEFAULT_OUT: Matrix = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
];

function fit(m: Matrix, rows: number, cols: number, fill: (i: number, j: number) => number): Matrix {
  return Array.from({ length: rows }, (_, i) => Array.from({ length: cols }, (_, j) => m[i]?.[j] ?? fill(i, j)));
}

export function MoeLab() {
  const mt = useMotionTokens();
  const [E, setE] = useState(4);
  const [k, setK] = useState(2);
  const [mode, setMode] = useState<RouteMode>("renorm");
  const [logits, setLogits] = useState(DEFAULT_LOGITS);
  const [outs, setOuts] = useState(DEFAULT_OUT);
  const reset = () => {
    setE(4);
    setK(2);
    setMode("renorm");
    setLogits(DEFAULT_LOGITS);
    setOuts(DEFAULT_OUT);
  };
  const changeE = (e: number) => {
    setE(e);
    setLogits(fit(logits, logits.length, e, (i, j) => Number((0.3 * Math.sin(i * 3 + j)).toFixed(2))));
    setOuts(fit(outs, e, 2, (i) => [Math.cos(i), Math.sin(i)].map((v) => Number(v.toFixed(2)))[0]!));
  };
  const r = useMemo(
    () =>
      attempt(() => {
        const rr = route(logits, k, mode);
        const expert = (e: number) => outs[e]!;
        const sparse = combine(rr, (e) => expert(e));
        const dense = combineDenseReference(rr, (e) => expert(e));
        return { rr, sparse, dense };
      }),
    [logits, k, mode, outs],
  );

  return (
    <LabFrame id="moe" onReset={reset}>
      <div className="lab-grid">
        <div className="lab-controls">
          <IntField label="专家数 E" value={E} min={1} max={8} onChange={changeE} />
          <IntField label="激活专家数 k（可故意设为大于 E）" value={k} min={1} max={9} onChange={setK} />
          <div className="field">
            <span className="cn-label" id="moe-mode">
              权重模式
            </span>
            <Tabs value={mode} onValueChange={(v) => setMode(v as RouteMode)}>
              <TabsList aria-labelledby="moe-mode" size="sm">
                <TabsTrigger value="renorm">renorm：选中后重新归一化</TabsTrigger>
                <TabsTrigger value="raw">raw：保留原始概率</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <MatrixEditor
            name="router logits（N × E）"
            value={logits}
            onChange={setLogits}
            rowLabels={TOK}
            colLabels={Array.from({ length: E }, (_, i) => `E${i}`)}
          />
          <MatrixEditor
            name="专家输出 o_e（E × 2）"
            value={outs}
            onChange={setOuts}
            rowLabels={Array.from({ length: E }, (_, i) => `E${i}`)}
          />
        </div>
        <div className="lab-out">
          {!r.ok ? (
            <ErrorBox error={r.error} />
          ) : (
            <>
              <MatrixView
                name="p = softmax(logits)"
                value={r.value.rr.tokens.map((t) => t.probs)}
                heat={1}
                rowLabels={TOK}
                colLabels={Array.from({ length: E }, (_, i) => `E${i}`)}
                note="每行和为 1"
              />
              <LayoutGroup>
                <div className="dispatch" role="list" aria-label="稀疏分发：每个专家收到的 token 与权重">
                  {r.value.rr.dispatch.map((toks, e) => (
                    <div
                      key={e}
                      role="listitem"
                      className="expert-col"
                      data-idle={toks.length === 0}
                      style={{ "--c": `var(--${COLORS[e % COLORS.length]})` } as React.CSSProperties}
                    >
                      <span className="h">
                        E{e}
                        <b>{toks.length} 个</b>
                      </span>
                      <div className="tok-chips">
                        {toks.map((t) => {
                          const tk = r.value.rr.tokens[t]!;
                          const g = tk.weights[tk.experts.indexOf(e)]!;
                          return (
                            <motion.span
                              layout
                              layoutId={`tok-${t}-${tk.experts.indexOf(e)}`}
                              key={`${t}-${tk.experts.indexOf(e)}`}
                              className="tok-chip"
                              transition={{ duration: mt.duration, ease: mt.ease }}
                            >
                              {TOK[t]} <b>g={fmt(g, 2)}</b>
                            </motion.span>
                          );
                        })}
                        {toks.length === 0 && (
                          <span className="faint" style={{ fontSize: "var(--fs-2xs)" }}>
                            本批次未执行
                          </span>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </LayoutGroup>
              <MatrixView
                name="MoE(h_t) = Σ g_e o_e"
                value={r.value.sparse.output}
                rowLabels={TOK}
                note={`稀疏实现与全专家参考实现最大差 ${fmt(Math.max(...r.value.sparse.output.flatMap((row, t) => row.map((v, j) => Math.abs(v - r.value.dense[t]![j]!)))), 2)}`}
              />
              <Bars
                label="负载份额 f_e（按 N·k 归一化）"
                items={r.value.rr.f.map((f, e) => ({ name: `f · E${e}`, value: f, c: `var(--${COLORS[e % COLORS.length]})` }))}
              />
              <Bars
                label="平均路由概率 p̄_e"
                items={r.value.rr.pBar.map((p, e) => ({ name: `p̄ · E${e}`, value: p, c: `var(--${COLORS[e % COLORS.length]})` }))}
              />
              <KV
                items={[
                  { k: "L_balance = E Σ f p̄", v: fmt(r.value.rr.balanceLoss, 4), unit: "均匀时 = 1" },
                  { k: "专家前向次数（稀疏）", v: r.value.sparse.calls, unit: `= N·k = ${logits.length}·${k}` },
                  { k: "全专家实现次数", v: r.value.rr.denseCalls, unit: "= N·E" },
                ]}
              />
              {r.value.rr.warnings.map((w) => (
                <Note key={w} tone="warn" title="注意">
                  {w}
                </Note>
              ))}
              <Note title="演示分数与真实训练的区别">
                这里的 router logits 是你手动输入的演示值。真实模型中 logits = W_r h 由训练学习；Top-K 的选择本身不可微，router
                只能通过被选中专家的权重 g 和负载均衡损失里的 p̄ 得到梯度。真实训练后的负载见 Ablation Workbench。
              </Note>
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
