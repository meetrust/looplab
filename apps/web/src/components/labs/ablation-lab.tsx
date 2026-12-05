import { type ExperimentBundle, type ExperimentRun, VARIANT_LABEL, type VariantId } from "@looplab/core/schema";
import type { ExperimentBundleV2 } from "@looplab/core/schema-v2";
import { DENSE_MATMUL_ESTIMATOR, formatCount, summarizeSample } from "@looplab/core";
import { FileUp, FlaskConical, Trash2 } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EmptyState, Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { importExperimentJson, MAX_BUNDLE_BYTES } from "@/lib/experiment-import";
import { type LoadedStudy, loadStudyShard, studyIndex } from "@/lib/formal-study";
import { Bars, fmt, heatClass, KV, LabFrame } from "./kit";
import { LinePlot } from "./plot";
import { ResearchResults } from "./research-results";

type WorkbenchData =
  | { version: 1; data: ExperimentBundle; archive: boolean; source: string }
  | { version: 2; data: ExperimentBundleV2; study?: LoadedStudy; source: string };

class ImportError extends Error {
  constructor(readonly errors: string[]) {
    super("数据校验失败");
  }
}

const VC: Record<VariantId, "l1" | "l4" | "l2" | "l7"> = { A_dense: "l1", B_moe: "l4", C_loop_dense: "l2", D_loop_moe: "l7" };
const ORDER: VariantId[] = ["A_dense", "B_moe", "C_loop_dense", "D_loop_moe"];
const nf = (v: number | null | undefined, d = 3) => (v === null || v === undefined ? "未测" : fmt(v, d));
const hasCurrentBudget = (r: ExperimentRun) => r.budget.flopsFormula.startsWith(DENSE_MATMUL_ESTIMATOR);

export function AblationLab({ resultHeading = "h2" }: { resultHeading?: "h2" | "h3" }) {
  const [result, setResult] = useState<WorkbenchData | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [paste, setPaste] = useState("");
  const [shard, setShard] = useState(studyIndex.primaryShard);
  const [pending, setPending] = useState(false);
  const request = useRef<AbortController | null>(null);
  const fileId = useId();
  const pasteId = useId();
  const studyId = useId();
  useEffect(() => () => request.current?.abort(), []);

  const clear = () => {
    request.current?.abort();
    request.current = null;
    setResult(null);
    setErrors([]);
    setPending(false);
  };
  const load = async (read: (signal: AbortSignal) => Promise<WorkbenchData>) => {
    request.current?.abort();
    const current = new AbortController();
    request.current = current;
    setErrors([]);
    setPending(true);
    try {
      const next = await read(current.signal);
      if (!current.signal.aborted) setResult(next);
    } catch (error) {
      if (!current.signal.aborted)
        setErrors(error instanceof ImportError ? error.errors : [error instanceof Error ? error.message : "无法读取文件"]);
    } finally {
      if (request.current === current) {
        request.current = null;
        setPending(false);
      }
    }
  };
  const fromText = (raw: string, source: string, archive = false): WorkbenchData => {
    const imported = importExperimentJson(raw);
    if (!imported.ok) throw new ImportError(imported.errors);
    if (imported.version === 1) return { ...imported, source, archive };
    if (archive) throw new Error("内置历史记录必须使用 V1。");
    return { ...imported, source };
  };

  return (
    <LabFrame
      id="ablation"
      onReset={() => {
        clear();
        setPaste("");
        setShard(studyIndex.primaryShard);
      }}
    >
      <div className="stack">
        <div className="field">
          <label className="cn-label" htmlFor={studyId}>
            正式研究分片
          </label>
          <NativeSelect id={studyId} value={shard} onChange={(e) => setShard(e.target.value)}>
            {studyIndex.shards.map((entry) => (
              <option key={entry.id} value={entry.id}>
                {entry.label}
              </option>
            ))}
          </NativeSelect>
          <div className="btn-row">
            <Button
              onClick={() =>
                void load(async (signal) => {
                  const entry = studyIndex.shards.find((item) => item.id === shard);
                  if (!entry) throw new Error("找不到正式研究分片。");
                  const study = await loadStudyShard(entry, signal);
                  return { version: 2, data: study.bundle, study, source: entry.label };
                })
              }
            >
              查看正式研究
            </Button>
          </div>
        </div>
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
              onChange={(e) => {
                const file = e.currentTarget.files?.[0];
                e.currentTarget.value = "";
                if (!file) return;
                void load(async () => {
                  if (file.size > MAX_BUNDLE_BYTES) throw new Error("JSON 文件大小超过 16 MiB");
                  const bytes = await file.arrayBuffer();
                  const raw = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
                  return fromText(raw, "本地文件：" + file.name);
                });
              }}
            />
            <div className="btn-row">
              <Button
                variant="primary"
                onClick={() =>
                  void load(async () => {
                    const mod = await import("@/content/data/ablation-vartrack-params.json?raw");
                    return fromText(mod.default, "仓库内置：python/runs/ablation-vartrack-params.json（本项目沙箱 CPU 真实运行）", true);
                  })
                }
              >
                <FlaskConical aria-hidden="true" />
                载入仓库内置的真实 smoke 运行结果
              </Button>
              {result && (
                <Button variant="ghost" onClick={clear}>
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
              placeholder='如 {"schemaVersion": 2, "runs": [...]}'
              maxLength={MAX_BUNDLE_BYTES}
              rows={3}
            />
            <div className="btn-row">
              <Button onClick={() => void load(async () => fromText(paste, "粘贴的文本"))} disabled={!paste.trim()}>
                <FileUp aria-hidden="true" />
                校验并导入粘贴的 JSON
              </Button>
            </div>
          </div>
        </div>
      </div>
      {pending && (
        <p className="dim" role="status">
          正在读取与校验实验数据…
        </p>
      )}
      {errors.length > 0 && (
        <div className="err" role="alert">
          <b>数据校验失败：</b>
          <ul className="blk-list" style={{ marginTop: 4 }}>
            {errors.map((error, i) => (
              <li key={i}>{error}</li>
            ))}
          </ul>
        </div>
      )}
      {!result ? (
        <EmptyState title="还没有导入实验数据。" action="查看正式研究，或导入 Python 的 V2 导出。历史 smoke 记录也可以单独加载。" />
      ) : result.version === 1 ? (
        <BundleView bundle={result.data} archive={result.archive} source={result.source} />
      ) : (
        <ResearchResults
          Heading={resultHeading}
          key={result.data.bundleId}
          bundle={result.data}
          source={result.source}
          study={result.study}
        />
      )}
    </LabFrame>
  );
}

function BundleView({ bundle, archive, source }: { bundle: ExperimentBundle; archive: boolean; source: string }) {
  const runs = bundle.runs;
  const seeds = [...new Set(runs.map((r) => r.seed))];
  const moeRuns = runs.filter((r) => r.routing);
  const [sel, setSel] = useState("");
  const routingId = useId();
  const selRun = moeRuns.find((r) => r.id === sel) ?? moeRuns.at(0);
  const byVariant = useMemo(
    () => ORDER.map((v) => ({ v, runs: runs.filter((r) => r.variant === v) })).filter((g) => g.runs.length),
    [runs],
  );
  const lengths = [...new Set(runs.flatMap((r) => r.final.lengthEval.map((row) => row.length)))].sort((a, b) => a - b);
  const hasLegacyBudget = runs.some((r) => !hasCurrentBudget(r));
  const hasDenseBudget = runs.some(hasCurrentBudget);

  return (
    <div className="stack lg">
      {bundle.synthetic ? (
        <Note tone="warn" title="合成演示数据">
          {source}。V1 legacy；文件标记为 synthetic，曲线与数值用于界面演示。
        </Note>
      ) : archive ? (
        <Note title="真实运行，但规模很小">来源：{source}。V1 legacy · 历史 smoke，仅用于复核管线与练习读图。</Note>
      ) : (
        <Note title="外部未验证 · V1 legacy">
          {source}。文件声明规模为 {bundle.scale}。V1 缺少数据、评估及运行环境指纹，逐条显示原值。
        </Note>
      )}
      {hasLegacyBudget && (
        <Note tone="warn" title="历史预算口径（legacy）">
          未标注 dense-matmul-v2 的记录保留原始估算。旧 trainTokens 表示监督位置，准确率是 teacher-forced exact match。
          {archive && (
            <p>
              这八条仓库内置记录用理想因果算量乘以监督位置数。每组实际处理 460,800 个位置，其中 19,200
              个位置参与监督。历史时长包含周期验证，最终验证另计。
            </p>
          )}
        </Note>
      )}
      <KV
        items={[
          { k: "运行组数", v: runs.length },
          { k: "预算匹配方式（文件声明）", v: [...new Set(runs.map((r) => r.budget.matchMode))].join(" / ") },
          { k: "任务", v: [...new Set(runs.map((r) => r.task))].join(" / ") },
          { k: "设备（文件声明）", v: [...new Set(runs.map((r) => r.runtime.device))].join(" / ") },
        ]}
      />
      <ScrollRegion className="tbl sticky-first" label="运行汇总表">
        <table aria-label="运行汇总表">
          <caption>
            文件报告的参数量与训练矩阵乘法估算。匹配误差 = (x − D) / D。
            {hasDenseBudget && " dense-matmul-v2 按实际处理位置估算，详细计数见 Python 同批导出的预算账本。"}
          </caption>
          <thead>
            <tr>
              <th scope="col">运行</th>
              {!archive && <th scope="col">任务 · Seed · 设备</th>}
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
                <th scope="row" style={{ "--c": "var(--" + VC[r.variant] + ")" } as React.CSSProperties}>
                  {r.id}
                </th>
                {!archive && (
                  <td>
                    {r.task} · {r.seed} · {r.runtime.device}
                  </td>
                )}
                <td>{r.params.total.toLocaleString("en-US")}</td>
                <td>{formatCount(r.params.executedPerToken)}</td>
                <td>{r.budget.trainTokens.toLocaleString("en-US")}</td>
                <td title={r.budget.flopsFormula}>
                  {formatCount(r.budget.trainFlopsEstimate)} · {hasCurrentBudget(r) ? "完整矩阵" : "旧口径"}
                </td>
                <td>{r.budget.matchError === null ? "未测" : (r.budget.matchError * 100).toFixed(2) + "%"}</td>
                <td>{nf(r.final.valLoss, 4)}</td>
                <td>{nf(r.final.valPerplexity, 3)}</td>
                <td>{nf(r.runtime.durationSec, 1)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
      {archive && (
        <LinePlot
          label="验证集损失曲线"
          xLabel="训练步数"
          yLabel="val loss"
          series={runs.map((r) => ({
            name: r.id,
            c: VC[r.variant],
            dashed: r.seed !== seeds.at(0),
            points: r.curves.step.map((s, i) => ({ x: s, y: r.curves.valLoss[i] ?? null })).filter((p) => p.y !== null),
          }))}
        />
      )}
      {archive ? (
        <ScrollRegion className="tbl heat sticky-first" label="未见长度泛化表">
          <table>
            <caption>历史 teacher-forced exact match，按长度与 seed 报告平均值及样本 SD。</caption>
            <thead>
              <tr>
                <th scope="col">架构</th>
                {lengths.map((length) => (
                  <th key={length} scope="col">
                    {length}
                  </th>
                ))}
                <th scope="col">最终 val loss</th>
              </tr>
            </thead>
            <tbody>
              {byVariant.map(({ v, runs: rs }) => {
                const loss = summarizeSample(rs.map((r) => r.final.valLoss));
                return (
                  <tr key={v}>
                    <th scope="row" style={{ "--c": "var(--" + VC[v] + ")" } as React.CSSProperties}>
                      {VARIANT_LABEL[v]}
                    </th>
                    {lengths.map((length) => {
                      const values = rs.flatMap((r) => r.final.lengthEval.filter((row) => row.length === length));
                      const stats = summarizeSample(values.map((row) => row.accuracy));
                      if (stats.mean === null) return <td key={length}>未测</td>;
                      return (
                        <td key={length} className={"h " + heatClass(stats.mean, 1)}>
                          {(stats.mean * 100).toFixed(1)}%
                          <small>
                            ± {nf(stats.sampleSD === null ? null : stats.sampleSD * 100, 1)} · n={stats.n} ·{" "}
                            {values.every((row) => row.inDistribution) ? "ID" : "OOD"}
                          </small>
                        </td>
                      );
                    })}
                    <td>
                      {nf(loss.mean, 4)} ± {nf(loss.sampleSD, 3)} · n={loss.n}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </ScrollRegion>
      ) : (
        <ScrollRegion className="tbl sticky-first" label="历史逐 Run 评估">
          <table>
            <caption>V1 teacher-forced exact match。不同任务、设备或未知数据身份的记录保留逐条读数。</caption>
            <thead>
              <tr>
                {["Run", "长度", "分布", "样本数", "准确率"].map((item) => (
                  <th key={item} scope="col">
                    {item}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {runs.flatMap((run) =>
                run.final.lengthEval.map((row, i) => (
                  <tr key={run.id + ":" + i}>
                    <th scope="row">{run.id}</th>
                    <td>{row.length}</td>
                    <td>{row.inDistribution ? "ID" : "OOD"}</td>
                    <td>{row.samples}</td>
                    <td>{(row.accuracy * 100).toFixed(1)}%</td>
                  </tr>
                )),
              )}
            </tbody>
          </table>
        </ScrollRegion>
      )}
      {selRun && (
        <div className="stack">
          <div className="field">
            <label className="cn-label" htmlFor={routingId}>
              路由负载（选择一组 MoE 运行）
            </label>
            <NativeSelect id={routingId} value={selRun.id} onChange={(e) => setSel(e.target.value)}>
              {moeRuns.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.id}
                </option>
              ))}
            </NativeSelect>
          </div>
          <RoutingView run={selRun} />
        </div>
      )}
      {runs.some((r) => r.gates) && (
        <ScrollRegion className="tbl" label="门控统计表">
          <table>
            <caption>每个历史 Run 的门控 β 均值，按执行轮次顺序展示。</caption>
            <thead>
              <tr>
                <th scope="col">运行</th>
                <th scope="col">各轮 β 均值</th>
              </tr>
            </thead>
            <tbody>
              {runs
                .filter((r) => r.gates)
                .map((r) => (
                  <tr key={r.id}>
                    <th scope="row">{r.id}</th>
                    <td>{r.gates?.meanBeta.map((b) => fmt(b, 3)).join(" / ")}</td>
                  </tr>
                ))}
            </tbody>
          </table>
        </ScrollRegion>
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
