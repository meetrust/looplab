import { add, assertMatrix, broadcastShape, formatShape, type Matrix, matmul, mul, shapeOf, transpose } from "@looplab/core";
import { useMemo, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { attempt, ErrorBox, IntField, KV, LabFrame, MatrixEditor, MatrixView } from "./kit";

type Op = "matmul" | "transpose" | "add" | "mul";
const OPS: { id: Op; label: string; expr: string }[] = [
  { id: "matmul", label: "矩阵乘法 A @ B", expr: "A @ B" },
  { id: "transpose", label: "转置 Aᵀ", expr: "Aᵀ" },
  { id: "add", label: "广播加法 A + B", expr: "A + B" },
  { id: "mul", label: "逐元素乘 A ⊙ B", expr: "A ⊙ B" },
];

const DEFAULT_A: Matrix = [
  [1, 2, 3],
  [4, 5, 6],
];
const DEFAULT_B: Matrix = [
  [1, 0],
  [0, 1],
  [1, -1],
];

const PRESETS: { label: string; A: Matrix; B: Matrix; op: Op }[] = [
  {
    label: "预设：内维不匹配",
    A: [
      [1, 2, 3],
      [4, 5, 6],
    ],
    B: [
      [1, 2],
      [3, 4],
    ],
    op: "matmul",
  },
  { label: "预设：(3, 1) + (1, 4)", A: [[1], [2], [3]], B: [[10, 20, 30, 40]], op: "add" },
  {
    label: "预设：行向量加偏置",
    A: [
      [1, 2, 3],
      [4, 5, 6],
    ],
    B: [[0.5, -0.5, 1]],
    op: "add",
  },
];

function resize(m: Matrix, r: number, c: number): Matrix {
  return Array.from({ length: r }, (_, i) => Array.from({ length: c }, (_, j) => m[i]?.[j] ?? 0));
}

export function TensorLab() {
  const [A, setA] = useState(DEFAULT_A);
  const [B, setB] = useState(DEFAULT_B);
  const [op, setOp] = useState<Op>("matmul");
  const reset = () => {
    setA(DEFAULT_A);
    setB(DEFAULT_B);
    setOp("matmul");
  };
  const [ar, ac] = shapeOf(A);
  const [br, bc] = shapeOf(B);

  const result = useMemo(
    () =>
      attempt(() => {
        assertMatrix(A, "A");
        assertMatrix(B, "B");
        if (op === "matmul")
          return {
            out: matmul(A, B),
            rule: `${formatShape([ar, ac])} @ ${formatShape([br, bc])}：内维 ${ac} = ${br}，结果 ${formatShape([ar, bc])}，每个元素是 ${ac} 项乘积之和。`,
          };
        if (op === "transpose")
          return { out: transpose(A), rule: `${formatShape([ar, ac])} → ${formatShape([ac, ar])}：行列互换，(Aᵀ)ᵢⱼ = Aⱼᵢ。` };
        const s = broadcastShape([ar, ac], [br, bc]);
        const out = op === "add" ? add(A, B) : mul(A, B);
        const how = [0, 1].map((d) => {
          const x = d === 0 ? ar : ac;
          const y = d === 0 ? br : bc;
          const axis = d === 0 ? "行" : "列";
          return x === y
            ? `${axis}数相等（${x}）`
            : x === 1
              ? `A 的${axis}数为 1，沿${axis}复制到 ${y}`
              : `B 的${axis}数为 1，沿${axis}复制到 ${x}`;
        });
        return { out, rule: `${formatShape([ar, ac])} 与 ${formatShape([br, bc])} 广播为 ${formatShape(s)}：${how.join("；")}。` };
      }),
    [A, B, op, ar, ac, br, bc],
  );
  const macs = op === "matmul" ? ar * ac * bc : null;

  return (
    <LabFrame id="tensor" onReset={reset}>
      <Tabs value={op} onValueChange={(v) => setOp(v as Op)}>
        <TabsList aria-label="运算">
          {OPS.map((o) => (
            <TabsTrigger key={o.id} value={o.id}>
              {o.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <div className="lab-grid">
        <div className="lab-controls">
          <div className="grid two" style={{ gap: "var(--sp-3)" }}>
            <IntField label="A 的行数" value={ar} min={1} max={5} onChange={(r) => setA(resize(A, r, ac))} />
            <IntField label="A 的列数" value={ac} min={1} max={5} onChange={(c) => setA(resize(A, ar, c))} />
          </div>
          <MatrixEditor name="A" value={A} onChange={setA} />
          {op !== "transpose" && (
            <>
              <div className="grid two" style={{ gap: "var(--sp-3)" }}>
                <IntField label="B 的行数" value={br} min={1} max={5} onChange={(r) => setB(resize(B, r, bc))} />
                <IntField label="B 的列数" value={bc} min={1} max={5} onChange={(c) => setB(resize(B, br, c))} />
              </div>
              <MatrixEditor name="B" value={B} onChange={setB} />
            </>
          )}
          <div className="btn-row">
            {PRESETS.map((p) => (
              <Button
                key={p.label}
                size="sm"
                onClick={() => {
                  setA(p.A);
                  setB(p.B);
                  setOp(p.op);
                }}
              >
                {p.label}
              </Button>
            ))}
          </div>
        </div>
        <div className="lab-out">
          {result.ok ? (
            <>
              <MatrixView name={OPS.find((o) => o.id === op)!.expr} value={result.value.out} />
              <Note title="形状规则">{result.value.rule}</Note>
              <KV
                items={[
                  { k: "A 形状", v: formatShape([ar, ac]) },
                  ...(op === "transpose" ? [] : [{ k: "B 形状", v: formatShape([br, bc]) }]),
                  { k: "结果形状", v: formatShape(shapeOf(result.value.out)) },
                  ...(macs !== null ? [{ k: "乘加次数", v: macs, unit: "MAC" }] : []),
                ]}
              />
            </>
          ) : (
            <>
              <ErrorBox error={result.error} />
              <Note title="怎么修">
                {op === "matmul"
                  ? "矩阵乘法要求 A 的列数等于 B 的行数。可以调整 B 的行数，或者对其中一个矩阵转置。"
                  : "广播从尾部维度对齐，每一维要么相等、要么其中一方为 1。把不匹配那一维改成 1 或改成相同大小。"}
              </Note>
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
