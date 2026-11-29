import { countParams, REFERENCE_CONFIG } from "@looplab/core";
import type { DataColor } from "@/components/ts/primitives";

export interface FlowStage {
  id: string;
  name: string;
  note: string;
  c: DataColor;
  stored: number;
  exec: number;
  loop?: boolean;
}

/**
 * 参考模型分段：存储参数与每 token 执行参数。口径与 Architecture Builder 相同——
 * 执行量按参与乘加的参数计，Embedding 查表记 0，LM Head 与 Embedding 共享权重但每个 token 都要算一次。
 * 两列分别等于 countParams 的 total 与 executedPerToken（单元测试核对）。
 */
export function referenceStages(): { stages: FlowStage[]; stored: number; exec: number } {
  const c = REFERENCE_CONFIG;
  const p = countParams(c);
  const a = p.activePerBlockExecution;
  const stages: FlowStage[] = [
    { id: "emb", name: "Embedding", note: "V × d，查表", c: "l0", stored: p.embedding, exec: 0 },
    { id: "pre", name: `Prelude × ${c.prelude}`, note: "独立 Block，算 1 遍", c: "l1", stored: c.prelude * p.block, exec: c.prelude * a },
    {
      id: "core",
      name: `Core × ${c.core}`,
      note: `共享 Block，算 T = ${c.T} 遍`,
      c: "l7",
      stored: c.core * p.block + p.gates,
      exec: c.core * c.T * a + p.gates,
      loop: true,
    },
    { id: "coda", name: `Coda × ${c.coda}`, note: "独立 Block，算 1 遍", c: "l2", stored: c.coda * p.block, exec: c.coda * a },
    {
      id: "head",
      name: "Norm + LM Head",
      note: c.tieEmbeddings ? "与 Embedding 共享权重" : "独立 V × d",
      c: "l0",
      stored: p.finalNorm + p.lmHead,
      exec: p.finalNorm + c.vocab * c.d,
    },
  ];
  return { stages, stored: p.total, exec: p.executedPerToken };
}
