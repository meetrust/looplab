import { type ExperimentBundle, type ExperimentRun, parseExperimentBundle, VARIANT_LABEL, type VariantId } from "@looplab/core/schema";
import { DENSE_MATMUL_ESTIMATOR, formatCount, meanStd } from "@looplab/core";
import { FileUp, FlaskConical, Trash2 } from "lucide-react";
import { useId, useMemo, useState } from "react";
import { EmptyState, Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Bars, fmt, heatClass, KV, LabFrame } from "./kit";
import { LinePlot } from "./plot";

const VC: Record<VariantId, "l1" | "l4" | "l2" | "l7"> = { A_dense: "l1", B_moe: "l4", C_loop_dense: "l2", D_loop_moe: "l7" };
const ORDER: VariantId[] = ["A_dense", "B_moe", "C_loop_dense", "D_loop_moe"];
const nf = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? "未测" : fmt(v, d));
const hasCurrentBudget = (r: ExperimentRun) => r.budget.flopsFormula.startsWith(DENSE_MATMUL_ESTIMATOR);

export function AblationLab() {
  const [bundle, setBundle] = useState<ExperimentBundle | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [paste, setPaste] = useState("");
  const [source, setSource] = useState("");
  const fileId = useId();
  const pasteId = useId();

  const accept = (input: unknown, from: string) => {
    const r = parseExperimentBundle(input);
    if (r.ok) {
      setBundle(r.data);
      setErrors([]);
      setSource(from);
    } else {
      setErrors(r.errors);
    }
  };
  const loadSample = async () => {
    const mod = await import("@/content/data/ablation-vartrack-params.json");
    accept(mod.default, "仓库内置：python/runs/ablation-vartrack-params.json（本项目沙箱 CPU 真实运行）");
  };

  return (
    <LabFrame
      id="ablation"
      onReset={() => {
        setBundle(null);
        setErrors([]);
        setPaste("");
      }}
    >
      <div className="grid two">
        <div className="field">
          <label className="cn-label" htmlFor={fileId}>
            导入 Python 导出的 JSON 文件
          </label>
          <input
            id={fileId}
            className="cn-input"
            type="file"
            accept="application/json,.json"
            style={{ paddingTop: 6 }}
            onChange={async (e) => {
              const f = e.target.files?.[0];
              if (f) accept(await f.text(), `本地文件：${f.name}`);
            }}
          />
          <div className="btn-row">
            <Button variant="primary" onClick={loadSample}>
              <FlaskConical aria-hidden="true" />
              载入仓库内置的真实 smoke 运行结果
            </Button>
            {bundle && (
              <Button variant="ghost" onClick={() => setBundle(null)}>
                <Trash2 aria-hidden="true" />
                清空已导入数据
              </Button>
            )}
          </div>
        </div>
        <div className="field">
          <label className="cn-label" htmlFor={pasteId}>
            或粘贴 JSON 文本
          </label>
          <Textarea
            id={pasteId}
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder='如 {"schemaVersion": 1, "runs": [...]}'
            rows={3}
          />
          <div className="btn-row">
            <Button onClick={() => accept(paste, "粘贴的文本")} disabled={!paste.trim()}>
              <FileUp aria-hidden="true" />
              校验并导入粘贴的 JSON
            </Button>
          </div>
        </div>
      </div>
      {errors.length > 0 && (
        <div className="err" role="alert">
          <b>数据校验失败：</b>
          <ul className="blk-list" style={{ marginTop: 4 }}>
            {errors.map((e) => (
              <li key={e}>{e}</li>
            ))}
          </ul>
        </div>
      )}
      {!bundle ? (
        <EmptyState
          title="还没有导入实验数据。"
          action="在 python/ 目录运行 uv run looplab ablate 生成 JSON 后导入，或载入仓库内置的真实 smoke 运行结果。"
        />
      ) : (
        <BundleView bundle={bundle} source={source} />
      )}
    </LabFrame>
  );
}

function BundleView({ bundle, source }: { bundle: ExperimentBundle; source: string }) {
  const runs = bundle.runs;
  const seeds = [...new Set(runs.map((r) => r.seed))];
  const moeRuns = runs.filter((r) => r.routing);
  const [sel, setSel] = useState(moeRuns[0]?.id ?? "");
  const selRun = moeRuns.find((r) => r.id === sel) ?? moeRuns[0];
  const byVariant = useMemo(
    () => ORDER.map((v) => ({ v, runs: runs.filter((r) => r.variant === v) })).filter((g) => g.runs.length),
    [runs],
  );
  const lengths = [...new Set(runs.flatMap((r) => r.final.lengthEval.map((l) => l.length)))].sort((a, b) => a - b);
  const ref = runs.find((r) => r.variant === "D_loop_moe");
  const hasLegacyBudget = runs.some((r) => !hasCurrentBudget(r));
  const hasDenseBudget = runs.some(hasCurrentBudget);

  return (
    <div className="stack lg">
      {bundle.synthetic ? (
        <Note tone="warn" title="合成演示数据">
          这份文件标记为 synthetic：曲线与数值是构造出来演示界面用的，不得作为真实性能跑分。
        </Note>
      ) : (
        <Note title="真实运行，但规模很小">
          来源：{source}。规模 {bundle.scale}：{bundle.description}。这是检查管线与对照方法的 smoke 实验，不是性能跑分；结论只适用于这个
          tiny 设置。
        </Note>
      )}
      {hasLegacyBudget && (
        <Note tone="warn" title="历史预算口径（legacy）">
          未标注 dense-matmul-v2 的记录保留文件中的原始估算。仓库内置的历史记录用理想因果算量乘以监督位置数， 每组实际处理 460,800
          个位置，其中 19,200 个位置参与监督。历史时长包含周期验证，最终验证另计。
        </Note>
      )}
      <KV
        items={[
          { k: "运行组数", v: runs.length, unit: `${byVariant.length} 类 × ${seeds.length} 个种子` },
          {
            k: "预算匹配方式",
            v:
              runs[0]!.budget.matchMode === "params"
                ? "近似同参数量"
                : runs[0]!.budget.matchMode === "flops"
                  ? "近似同训练 FLOPs"
                  : "同数据量",
          },
          { k: "任务", v: runs[0]!.task },
          { k: "设备", v: runs[0]!.runtime.device },
          { k: "生成器", v: bundle.generator },
        ]}
      />
      <ScrollRegion className="tbl sticky-first" label="运行汇总表">
        <table>
          <caption>
            文件报告的参数量与训练矩阵乘法估算。匹配误差 = (x − D) / D。
            {hasDenseBudget && " dense-matmul-v2 按实际处理位置估算，详细计数见 Python 同批导出的预算账本。"}
          </caption>
          <thead>
            <tr>
              <th scope="col">运行</th>
              <th scope="col">总参数</th>
              <th scope="col">执行参数 / token</th>
              <th scope="col">监督位置</th>
              <th scope="col">训练 FLOPs（估算）</th>
              <th scope="col">匹配误差</th>
              <th scope="col">验证 loss</th>
              <th scope="col">困惑度</th>
              <th scope="col">时长 s</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id}>
                <th scope="row" style={{ "--c": `var(--${VC[r.variant]})` } as React.CSSProperties}>
                  {r.id}
                </th>
                <td>{r.params.total.toLocaleString("en-US")}</td>
                <td>{formatCount(r.params.executedPerToken)}</td>
                <td>{r.budget.trainTokens.toLocaleString("en-US")}</td>
                <td title={r.budget.flopsFormula}>
                  {formatCount(r.budget.trainFlopsEstimate)} · {hasCurrentBudget(r) ? "完整矩阵" : "旧口径"}
                </td>
                <td>{r.budget.matchError === null ? "未测" : `${(r.budget.matchError * 100).toFixed(2)}%`}</td>
                <td>{nf(r.final.valLoss, 4)}</td>
                <td>{nf(r.final.valPerplexity, 3)}</td>
                <td>{nf(r.runtime.durationSec, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      <LinePlot
        label="验证集损失曲线"
        xLabel="训练步数"
        yLabel="val loss"
        series={runs.map((r) => ({
          name: r.id,
          c: VC[r.variant],
          dashed: r.seed !== seeds[0],
          points: r.curves.step.map((s, i) => ({ x: s, y: r.curves.valLoss[i] ?? null })).filter((p) => p.y !== null),
        }))}
      />
      <ScrollRegion className="tbl heat sticky-first" label="未见长度泛化表">
        <table>
          <caption>
            teacher-forced exact match（答案与结束符每个位置的 argmax 都正确），{seeds.length} 个种子取平均 ±
            标准差；带“分布外”标记的长度在训练中没有出现。
          </caption>
          <thead>
            <tr>
              <th scope="col">架构</th>
              {lengths.map((L) => {
                const inD = runs[0]!.final.lengthEval.find((l) => l.length === L)?.inDistribution;
                return (
                  <th key={L} scope="col">
                    {L}
                    {inD ? "" : " · 分布外"}
                  </th>
                );
              })}
              <th scope="col">最终 val loss</th>
            </tr>
          </thead>
          <tbody>
            {byVariant.map(({ v, runs: rs }) => {
              const vl = meanStd(rs.map((r) => r.final.valLoss ?? Number.NaN));
              return (
                <tr key={v}>
                  <th scope="row" style={{ "--c": `var(--${VC[v]})` } as React.CSSProperties}>
                    {VARIANT_LABEL[v]}
                  </th>
                  {lengths.map((L) => {
                    const accs = rs.flatMap((r) => r.final.lengthEval.filter((l) => l.length === L).map((l) => l.accuracy));
                    if (!accs.length) return <td key={L}>未测</td>;
                    const { m, s } = meanStd(accs);
                    return (
                      <td key={L} className={`h ${heatClass(m, 1)}`}>
                        {(m * 100).toFixed(1)}%<small>± {(s * 100).toFixed(1)}</small>
                      </td>
                    );
                  })}
                  <td>
                    {fmt(vl.m, 4)} ± {fmt(vl.s, 3)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </ScrollRegion>
      {selRun && (
        <div className="stack">
          <div className="field">
            <span className="cn-label" id="abl-run">
              路由负载（选择一组 MoE 运行）
            </span>
            <Tabs value={selRun.id} onValueChange={(v) => setSel(String(v))}>
              <TabsList aria-labelledby="abl-run" size="sm">
                {moeRuns.map((r) => (
                  <TabsTrigger key={r.id} value={r.id}>
                    {r.id}
                  </TabsTrigger>
                ))}
              </TabsList>
            </Tabs>
          </div>
          <RoutingView run={selRun} />
        </div>
      )}
      {runs.some((r) => r.gates) && (
        <ScrollRegion className="tbl" label="门控统计表">
          <table>
            <caption>每轮门控 β 在真实 token 上的均值（不含 PAD）；β 接近 1 表示该轮几乎完全采用核心的新状态。</caption>
            <thead>
              <tr>
                <th scope="col">运行</th>
                {runs
                  .find((r) => r.gates)!
                  .gates!.meanBeta.map((_, i) => (
                    <th key={i} scope="col">
                      β 均值 · 轮 {i}
                    </th>
                  ))}
              </tr>
            </thead>
            <tbody>
              {runs
                .filter((r) => r.gates)
                .map((r) => (
                  <tr key={r.id}>
                    <th scope="row" style={{ "--c": `var(--${VC[r.variant]})` } as React.CSSProperties}>
                      {r.id}
                    </th>
                    {r.gates!.meanBeta.map((b, i) => (
                      <td key={i}>{fmt(b, 3)}</td>
                    ))}
                  </tr>
                ))}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {ref && (
        <Note title="预算差异怎么读">
          参照组为 D（Loop-MoE，{ref.params.total.toLocaleString("en-US")} 参数，L_eff ={" "}
          {ref.config.prelude + ref.config.core * ref.config.T + ref.config.coda}
          ）。比较预算前先核对估算口径与处理位置数。循环模型复用权重， 跨轮执行次数仍计入算量。每组报告相对 D 的匹配误差；负结果也应记录。
        </Note>
      )}
    </div>
  );
}

function RoutingView({ run }: { run: ExperimentRun }) {
  const r = run.routing!;
  const E = r.load[0]?.length ?? 0;
  return (
    <div className="grid two">
      {r.layers.map((layer, i) => (
        <div key={layer} className="card" style={{ padding: "var(--sp-4)" }}>
          <p className="card-title mono">{layer}</p>
          <Bars
            label={`${layer} 的专家负载份额`}
            items={r.load[i]!.map((f, e) => ({ name: `E${e}`, value: f, c: `var(--l${(e % 7) + 1})` }))}
            max={1}
          />
          <p>均匀负载为 {fmt(1 / E, 3)}。</p>
        </div>
      ))}
      <KV items={[{ k: "平均 L_balance", v: nf(r.balanceLoss, 4), unit: "均匀时 = 1" }]} />
    </div>
  );
}
