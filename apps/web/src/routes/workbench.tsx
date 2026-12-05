import { countParams, estimateMatmulBudget, formatCount, REFERENCE_CONFIG } from "@looplab/core";
import { createFileRoute } from "@tanstack/react-router";
import { AblationLab } from "@/components/labs/ablation-lab";
import { ArchDiagram, ArchitectureLab } from "@/components/labs/architecture-lab";
import { Atlas } from "@/components/shell/atlas";
import { CodeBlock } from "@/components/ts/code";
import { Eyebrow, Figure, SectionHead, Stat } from "@/components/ts/primitives";

export const Route = createFileRoute("/workbench")({
  head: () => ({ meta: [{ title: "模型工作台 · LoopLab" }] }),
  component: Workbench,
});

function Workbench() {
  const p = countParams(REFERENCE_CONFIG);
  const b = estimateMatmulBudget(REFERENCE_CONFIG, REFERENCE_CONFIG.context);
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>RESEARCH WORKBENCH</Eyebrow>
        <h1>模型工作台</h1>
        <p className="lede">核对模型配置与计算预算，查看冻结的正式研究结果，或导入 Python 导出的 V1 / V2 JSON。</p>
        <div className="stats" data-ts-repeat-group="workbench-stats" data-ts-gap="sp-3">
          <Stat value={p.total.toLocaleString("en-US")} label="参考模型总参数（去重）" />
          <Stat value={p.effectiveDepth} label="有效层执行 L_eff = 1 + 2·2 + 1" />
          <Stat value={formatCount(p.unsharedTotal)} label="同深度不共享对照的参数" />
          <Stat value={formatCount(b.trainDenseMatmulFlopsPerPositionEstimate)} label="训练 FLOPs / 位置（完整矩阵估算，N = 512）" />
        </div>
      </section>
      <section aria-labelledby="wb-arch-h">
        <SectionHead
          idx="01"
          title="参考模型结构"
          sub="d = 256，4 头，Prelude 1 · Core 2 · Coda 1，T = 2，E = 4，k = 2，f = 512，V = 4096，N = 512；四个独立 Block 都是 MoE。"
          meta="STRUCTURE"
          id="wb-arch-h"
        />
        <Figure fig="FIG.01" title="Prelude → Core × T → Coda" hint="虚线框 = 同一组参数循环使用 · 数字为该部分参数量">
          <ArchDiagram c={REFERENCE_CONFIG} />
        </Figure>
      </section>
      <section aria-labelledby="wb-budget-h">
        <SectionHead
          idx="02"
          title="参数与计算预算"
          sub="修改模型维度与本次输入长度，重算参数、完整矩阵与理想因果预算。"
          meta="BUDGET"
          id="wb-budget-h"
        />
        <ArchitectureLab />
      </section>
      <section aria-labelledby="wb-run-h">
        <SectionHead
          idx="03"
          title="在本地运行真实实验"
          sub="训练、生成与消融都在 Python 工程里由你本地启动；CPU 可完成 smoke 规模，检测到 CUDA / MPS 时自动使用。"
          meta="RUN"
          id="wb-run-h"
        />
        <CodeBlock
          lang="bash"
          title="终端"
          code={`cd python\nuv sync --locked\nuv run looplab params --preset reference          # 8,396,034\nuv run looplab train --preset tiny --task corpus --steps 300 --out runs/tiny\nuv run looplab generate --checkpoint runs/tiny/model.pt --prompt "注意力"\nuv run looplab experiment-v2 --experiment-id local-smoke --task parens --context 26 --steps 12 --warmup 2 --eval-every 3 --batch-size 4 --seeds 3 --device cpu --threads 1 --out runs/local-smoke`}
        />
      </section>
      <section aria-labelledby="wb-abl-h">
        <SectionHead idx="04" title="正式研究与实验导入" meta="ANALYSIS" id="wb-abl-h" />
        <AblationLab resultHeading="h3" />
      </section>
    </Atlas>
  );
}
