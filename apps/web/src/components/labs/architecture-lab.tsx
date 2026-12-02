import {
  type ArchConfig,
  countParams,
  estimateMatmulBudget,
  formatBytes,
  formatCount,
  REFERENCE_CONFIG,
  validateConfig,
} from "@looplab/core";
import { useState } from "react";
import { MathBlock } from "@/components/ts/math";
import { Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorBox, IntField, KV, LabFrame, Toggle } from "./kit";

const PRESETS: { label: string; c: ArchConfig }[] = [
  { label: "载入参考配置 ≈ 8.4M", c: REFERENCE_CONFIG },
  { label: "载入 CPU smoke 配置（d = 64）", c: { ...REFERENCE_CONFIG, d: 64, vocab: 64, context: 64, f: 128 } },
  { label: "载入无循环对照（T = 1）", c: { ...REFERENCE_CONFIG, prelude: 0, core: 4, coda: 0, T: 1, gate: "fixed" } },
];

export function ArchDiagram({ c }: { c: ArchConfig }) {
  const p = countParams(c);
  const nodes = [
    { t: "Embedding", d: `V × d = ${c.vocab} × ${c.d}${c.tieEmbeddings ? "，与 LM Head 共享" : ""}`, p: p.embedding, col: "l0" },
    ...(c.prelude ? [{ t: `Prelude × ${c.prelude}`, d: "独立 Block，执行 1 次", p: c.prelude * p.block, col: "l1" }] : []),
    {
      t: `Core × ${c.core}`,
      d: `共享 Block，执行 T = ${c.T} 轮${c.gate === "learned" ? "，逐轮门控" : "，固定 β"}`,
      p: c.core * p.block + p.gates,
      col: "l7",
      loop: c.T > 1,
    },
    ...(c.coda ? [{ t: `Coda × ${c.coda}`, d: "独立 Block，执行 1 次", p: c.coda * p.block, col: "l2" }] : []),
    { t: "Norm + LM Head", d: c.tieEmbeddings ? "W_out = Embeddingᵀ，不另计参数" : "独立 V × d", p: p.finalNorm + p.lmHead, col: "l0" },
  ];
  return (
    <ol className="arch" aria-label="模型结构：从输入到输出">
      {nodes.map((n) => (
        <li
          key={n.t}
          className={`arch-node ${"loop" in n && n.loop ? "loop" : ""}`}
          style={{ "--c": `var(--${n.col})` } as React.CSSProperties}
        >
          <span className="t">{n.t}</span>
          <span className="d">{n.d}</span>
          <span className="p">{n.p.toLocaleString("en-US")} 参数</span>
        </li>
      ))}
    </ol>
  );
}

export function ArchitectureLab() {
  const [c, setC] = useState<ArchConfig>(REFERENCE_CONFIG);
  const [actualN, setActualN] = useState(REFERENCE_CONFIG.context);
  const load = (config: ArchConfig) => {
    setC(config);
    setActualN(config.context);
  };
  const set =
    <K extends keyof ArchConfig>(k: K) =>
    (v: ArchConfig[K]) =>
      setC((o) => ({ ...o, [k]: v }));
  const config = c.ffn === "dense" ? { ...c, E: 1, k: 1 } : c;
  const issues = validateConfig(config);
  const errors = issues.filter((i) => i.level === "error");
  let r = null;
  let budgetError = "";
  if (!errors.length) {
    try {
      r = { p: countParams(config), b: estimateMatmulBudget(config, actualN) };
    } catch (error) {
      if (!(error instanceof RangeError)) throw error;
      budgetError = error.message;
    }
  }
  const ffnFlops = c.ffn === "moe" ? "2dE+6kdf" : "6df";

  return (
    <LabFrame id="architecture" onReset={() => load(REFERENCE_CONFIG)}>
      <div className="btn-row">
        {PRESETS.map((pr) => (
          <Button key={pr.label} size="sm" onClick={() => load(pr.c)}>
            {pr.label}
          </Button>
        ))}
      </div>
      <div className="lab-grid">
        <div className="lab-controls">
          <IntField label="隐藏维度 d" value={c.d} min={8} max={2048} onChange={set("d")} />
          <IntField label="注意力头数 h" value={c.heads} min={1} max={32} onChange={set("heads")} />
          <IntField label="词表大小 V" value={c.vocab} min={2} max={65536} onChange={set("vocab")} />
          <IntField
            label="最大上下文长度"
            value={c.context}
            min={1}
            max={8192}
            onChange={(context) => {
              setActualN((n) => (n === c.context ? context : Math.min(n, context)));
              set("context")(context);
            }}
          />
          <IntField label="实际输入长度 N" value={actualN} min={1} max={8192} onChange={setActualN} />
          <div className="grid three" style={{ gap: "var(--sp-3)" }}>
            <IntField label="Prelude" value={c.prelude} min={0} max={8} onChange={set("prelude")} />
            <IntField label="Core" value={c.core} min={1} max={8} onChange={set("core")} />
            <IntField label="Coda" value={c.coda} min={0} max={8} onChange={set("coda")} />
          </div>
          <IntField label="循环轮数 T" value={c.T} min={1} max={16} onChange={set("T")} />
          <div className="field">
            <span className="cn-label" id="arch-ffn">
              前馈层
            </span>
            <Tabs value={c.ffn} onValueChange={(v) => set("ffn")(v as ArchConfig["ffn"])}>
              <TabsList aria-labelledby="arch-ffn" size="sm">
                <TabsTrigger value="moe">稀疏 MoE</TabsTrigger>
                <TabsTrigger value="dense">稠密 SwiGLU</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          {c.ffn === "moe" && (
            <div className="grid two" style={{ gap: "var(--sp-3)" }}>
              <IntField label="专家数 E" value={c.E} min={1} max={64} onChange={set("E")} />
              <IntField label="激活 k" value={c.k} min={1} max={64} onChange={set("k")} />
            </div>
          )}
          <IntField label="中间维度 f" value={c.f} min={8} max={16384} onChange={set("f")} />
          <div className="field">
            <span className="cn-label" id="arch-gate">
              门控
            </span>
            <Tabs value={c.gate} onValueChange={(v) => set("gate")(v as ArchConfig["gate"])}>
              <TabsList aria-labelledby="arch-gate" size="sm">
                <TabsTrigger value="learned">独立逐轮可训练</TabsTrigger>
                <TabsTrigger value="fixed">固定 β（无参数）</TabsTrigger>
              </TabsList>
            </Tabs>
          </div>
          <Toggle label="Embedding 与 LM Head 共享权重" checked={c.tieEmbeddings} onChange={set("tieEmbeddings")} />
        </div>
        <div className="lab-out">
          {errors.map((e) => (
            <ErrorBox key={e.message} error={e.message} />
          ))}
          {budgetError && <ErrorBox error={budgetError} />}
          {issues
            .filter((i) => i.level === "warning")
            .map((w) => (
              <Note key={w.message} tone="warn" title="提示">
                {w.message}
              </Note>
            ))}
          {r && (
            <>
              <ArchDiagram c={config} />
              <KV
                items={[
                  { k: "总参数（去重）", v: r.p.total.toLocaleString("en-US"), unit: formatCount(r.p.total) },
                  { k: "有效层执行 L_eff", v: r.p.effectiveDepth, unit: `= ${c.prelude} + ${c.core}·${c.T} + ${c.coda}` },
                  { k: "同深度不共享对照", v: formatCount(r.p.unsharedTotal), unit: `× ${(r.p.unsharedTotal / r.p.total).toFixed(2)}` },
                  { k: "每 token 执行参数量", v: formatCount(r.p.executedPerToken), unit: "共享参数按轮重复计" },
                  { k: "唯一激活参数上界", v: formatCount(r.p.uniqueActiveUpperBound) },
                  { k: "完整矩阵前向", v: formatCount(r.b.forwardDenseMatmulFlopsPerPosition), unit: "FLOPs / 位置" },
                  { k: "理想因果前向", v: formatCount(r.b.forwardIdealCausalMatmulFlopsPerPosition), unit: "FLOPs / 位置" },
                  {
                    k: "完整矩阵训练",
                    v: formatCount(r.b.trainDenseMatmulFlopsPerPositionEstimate),
                    unit: "FLOPs / 位置",
                  },
                  {
                    k: "理想因果训练",
                    v: formatCount(r.b.trainIdealCausalMatmulFlopsPerPositionEstimate),
                    unit: "FLOPs / 位置",
                  },
                  {
                    k: "前向 QKᵀ 与 AV",
                    v: `${formatCount(r.p.effectiveDepth * r.b.denseAttentionFlopsPerBlockPerPosition)} / ${formatCount(r.p.effectiveDepth * r.b.idealCausalAttentionFlopsPerBlockPerPosition)}`,
                    unit: `完整 / 理想 · N = ${r.b.actualN}`,
                  },
                  {
                    k: "理论权重容量",
                    v: `${formatBytes(r.b.weightBytesFp32)} / ${formatBytes(r.b.weightBytesBf16)}`,
                    unit: "fp32 / bf16",
                  },
                  { k: "理论 Adam 状态", v: formatBytes(r.b.trainStateBytesFp32), unit: "fp32 · 不含激活" },
                  { k: "理论 KV Cache", v: formatBytes(r.b.kvCacheBytesPerPositionBf16), unit: "bf16 / 位置" },
                ]}
              />
              <ScrollRegion className="tbl" label="参数分解表">
                <table>
                  <caption>同一个 Block 被循环使用时只计一次；门控为 T 组独立参数。</caption>
                  <thead>
                    <tr>
                      <th scope="col">组件</th>
                      <th scope="col">公式</th>
                      <th scope="col">参数</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>注意力 Q/K/V/O</td>
                      <td>4d²</td>
                      <td>{r.p.attentionPerBlock.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>两处 RMSNorm</td>
                      <td>2d</td>
                      <td>{r.p.normPerBlock.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>{c.ffn === "moe" ? "E 个 SwiGLU 专家" : "稠密 SwiGLU"}</td>
                      <td>{c.ffn === "moe" ? "3Edf" : "3df"}</td>
                      <td>{r.p.ffnPerBlock.toLocaleString("en-US")}</td>
                    </tr>
                    {c.ffn === "moe" && (
                      <tr>
                        <td>Router</td>
                        <td>dE</td>
                        <td>{r.p.routerPerBlock.toLocaleString("en-US")}</td>
                      </tr>
                    )}
                    <tr>
                      <th scope="row">P_block</th>
                      <td>合计</td>
                      <td>{r.p.block.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>独立 Block × {r.p.independentBlocks}</td>
                      <td>(P + C + D) · P_block</td>
                      <td>{r.p.blocks.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>Embedding（{c.tieEmbeddings ? "共享 LM Head" : "+ 独立 LM Head"}）</td>
                      <td>{c.tieEmbeddings ? "Vd" : "2Vd"}</td>
                      <td>{(r.p.embedding + r.p.lmHead).toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>逐轮门控</td>
                      <td>{c.gate === "learned" ? "T(2d + 1)" : "0"}</td>
                      <td>{r.p.gates.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <td>最终 RMSNorm</td>
                      <td>d</td>
                      <td>{r.p.finalNorm.toLocaleString("en-US")}</td>
                    </tr>
                    <tr>
                      <th scope="row">P</th>
                      <td>总计</td>
                      <td>{r.p.total.toLocaleString("en-US")}</td>
                    </tr>
                  </tbody>
                </table>
              </ScrollRegion>
              <MathBlock
                label="FLOPs"
                tex={`\\begin{aligned}
                  F_{\\mathrm{fwd}}&=L_{\\mathrm{eff}}[8d^2+${ffnFlops}+A(N)]+2dT\\,I_{\\mathrm{learned}}+2Vd\\\\
                  A_{\\mathrm{dense}}(N)&=4dN,\\quad A_{\\mathrm{causal}}(N)=2d(N+1)\\\\
                  F_{\\mathrm{train,step}}&\\approx 3\\,F_{\\mathrm{fwd}}\\,B N
                \\end{aligned}`}
              />
              <Note title="口径">
                完整矩阵口径对应当前 PyTorch 的 QKᵀ 与 AV，理想因果口径只计三角区域。FLOPs 只估算矩阵乘法，每步按实际输入 B × N
                个处理位置计，包含 PAD。 仅 learned 门控计入每轮 2d 次投影 FLOPs。训练状态和 KV Cache 为理论容量，当前生成路径没有缓存。
              </Note>
            </>
          )}
        </div>
      </div>
    </LabFrame>
  );
}
