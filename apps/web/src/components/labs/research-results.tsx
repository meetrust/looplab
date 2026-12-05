import {
  analyzeContrasts,
  type ContrastResult,
  type EvaluationCounts,
  MATCH_DIMENSION,
  type StudyRun,
  summarizeStrata,
} from "@looplab/core";
import type { ExperimentBundleV2 } from "@looplab/core/schema-v2";
import { type ReactNode, useId, useMemo, useState } from "react";
import { Note } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { NativeSelect } from "@/components/ui/native-select";
import { buildContrasts, isPrimary, type LoadedStudy, PRIMARY_MIN_PAIRS, studyAsset, studyIndex } from "@/lib/formal-study";
import { KV } from "./kit";
import { LinePlot } from "./plot";

const count = (value: number) => value.toLocaleString("en-US");
const number = (value: number | null | undefined, digits = 4) => (value == null ? "未测" : value.toFixed(digits).replace(/^-/, "−"));
const points = (ratio: number | null | undefined, digits = 9) => number(ratio == null ? null : ratio * 100, digits);
const status = { completed: "已完成", failed: "失败", blocked: "受阻" };
const match = { matched: "已匹配", unmatched: "不匹配", unmeasured: "未测" };
const modes = { data: "处理位置匹配", params: "参数匹配", flops: "完整矩阵 FLOPs 匹配", standalone: "独立运行" };
const scales = { smoke: "smoke", small: "small", reference: "reference（精确参考配置）", custom: "custom" };

function distinct(values: readonly string[]) {
  return [...new Set(values)].join(" / ");
}

type ResultHeading = "h2" | "h3";

export function ResearchResults({
  Heading,
  bundle,
  source,
  study,
}: {
  Heading: ResultHeading;
  bundle: ExperimentBundleV2;
  source: string;
  study?: LoadedStudy;
}) {
  const identity = useId();
  const [runId, setRunId] = useState("");
  const [contrastIndex, setContrastIndex] = useState(0);
  const [split, setSplit] = useState<"validation" | "test">("test");
  const results = useMemo(() => analyzeContrasts(bundle, buildContrasts(bundle, study)), [bundle, study]);

  const primary = results.find((result) => isPrimary(study?.shard, result.contrast));
  const options = results.filter((result) => result !== primary);
  const selected = options[contrastIndex] ?? options.at(0);
  const run = bundle.runs.find((r) => r.id === runId) ?? bundle.runs.at(0);
  const completed = bundle.runs.filter((r) => r.status === "completed").length;
  const planned = bundle.comparison.variants.length * bundle.comparison.seeds.length;
  const dimension = bundle.comparison.mode === "standalone" ? null : MATCH_DIMENSION[bundle.comparison.mode];
  const assessments = bundle.runs.some((r) => r.data.testLevels.length > 0);
  const selectedSplit = assessments ? split : "validation";
  const strata = useMemo(() => summarizeStrata(bundle, selectedSplit), [bundle, selectedSplit]);
  const task = distinct(bundle.runs.map((r) => r.task));

  return (
    <div className="stack lg">
      {study ? (
        <Note title="正式研究 · 03-C">
          <p>
            仓库内置原件，已核验 SHA-256。内部验收依据包括本机受控原件审计与独立回执。主对话对私有 Test 原文及逐例生成轨迹的访问范围有限。
          </p>
          <p>
            分片 {study.shard.label} · 数据 SHA-256 <code>{study.shard.sha256}</code>。
          </p>
          <div>
            <a href={studyAsset(study.shard.file)} download>
              下载原始 V2 JSON
            </a>
          </div>
        </Note>
      ) : (
        <Note tone={bundle.synthetic ? "warn" : "info"} title={bundle.synthetic ? "合成演示数据" : "外部未验证 · V2"}>
          {source}。结构与科学语义校验通过。来源提交、运行与指标由文件声明，证据等级为外部未验证。
        </Note>
      )}
      <KV
        items={[
          { k: "任务", v: task },
          { k: "实际配置规模", v: distinct(bundle.runs.map((r) => scales[r.scale])) },
          {
            k: "比较协议",
            v: modes[bundle.comparison.mode],
            unit: dimension ? `阈值 ${points(bundle.comparison.threshold, 2)}%` : undefined,
          },
          { k: "计划终点", v: `${completed} / ${planned}`, unit: bundle.comparison.status === "complete" ? "完整" : "部分结果" },
        ]}
      />
      <p className="dim">
        {distinct(bundle.runs.map((r) => `${r.runtime.deviceName} · ${r.runtime.dtype} · PyTorch ${r.runtime.torchVersion}`))}
        {" · "}
        {bundle.versions.scienceContract} · {bundle.versions.experimentProtocol} · {bundle.versions.evaluationProtocol}
      </p>
      {study && <StudyOverview Heading={Heading} inputs={study.inputs} />}
      {primary && (
        <section className="stack" aria-labelledby={`${identity}-primary`}>
          <Heading id={`${identity}-primary`}>主要预注册对照</Heading>
          <Note
            title={
              primary.n < PRIMARY_MIN_PAIRS
                ? "有效配对不足，方向未定"
                : (primary.mean ?? 0) > 0
                  ? "预注册正向假设获支持"
                  : "预注册正向假设未获支持"
            }
          >
            Vartrack · FLOPs 匹配 · D_loop_moe − A_dense。对正式 Test 的 OOD hops 5、6、8 先按 hop 等权，再按训练 seed 配对。每 hop 分母
            128。
          </Note>
          <PairResults label="主要对照 Seed 配对明细" result={primary} />
        </section>
      )}
      <ResearchTable
        label="模型配置与实际预算"
        caption="每个 Run 使用实际输入长度 N。完整矩阵和理论三角均是训练 FLOPs 估算。运行时间在本分片一致的设备、精度、软件与计时范围内读取。"
        headers={[
          "Run",
          "状态",
          "配置",
          "唯一参数",
          "执行参数 / 位置",
          "有效深度",
          "已提交更新",
          "处理位置",
          "监督位置",
          "完整矩阵",
          "理论三角",
          "预算匹配",
          "训练秒数",
        ]}
        rows={bundle.runs.map((r) => ({
          key: r.id,
          cells: [
            r.id,
            status[r.status],
            `d=${r.config.d}，f=${r.config.f}，N=${r.plan.actualN}`,
            count(r.params.total),
            count(r.params.executedPerToken),
            r.config.prelude + r.config.core * r.config.T + r.config.coda,
            `${r.budget.totals.optimizerUpdates} / ${r.plan.steps}`,
            count(r.budget.totals.processedPositions),
            count(r.budget.totals.supervisedPositions),
            count(r.budget.totals.trainDenseMatmulEstimate),
            count(r.budget.totals.trainIdealCausalMatmulEstimate),
            dimension
              ? `${match[r.matching.status]} · ${r.matching.actualRelativeError ? points(r.matching.actualRelativeError[dimension], 3) + "%" : "偏差未测"}`
              : "不适用",
            number(r.runtime.trainDurationSec, 3),
          ],
        }))}
      />
      {options.length > 0 && (
        <section className="stack" aria-labelledby={`${identity}-pairs`}>
          <Heading id={`${identity}-pairs`}>{study ? "预注册次要与机制分析" : "分层 Seed 配对"}</Heading>
          <div className="field">
            <label className="cn-label" htmlFor={`${identity}-contrast`}>
              对照与分层
            </label>
            <NativeSelect
              id={`${identity}-contrast`}
              value={selected ? options.indexOf(selected) : 0}
              onChange={(e) => setContrastIndex(Number(e.target.value))}
            >
              {options.map(({ contrast }, i) => (
                <option key={i} value={i}>
                  {contrast.leftVariant} − {contrast.rightVariant} · {contrast.measurement.id}
                </option>
              ))}
            </NativeSelect>
          </div>
          {selected && <PairResults label="分层 Seed 配对明细" result={selected} />}
        </section>
      )}
      <section className="stack" aria-labelledby={`${identity}-strata`}>
        <Heading id={`${identity}-strata`}>生成评估的跨 Seed 分层统计</Heading>
        <div className="field">
          <label className="cn-label" htmlFor={`${identity}-split`}>
            评估数据划分
          </label>
          <NativeSelect
            id={`${identity}-split`}
            value={selectedSplit}
            onChange={(e) => setSplit(e.target.value === "test" ? "test" : "validation")}
          >
            <option value="validation">Validation</option>
            {assessments && <option value="test">Test</option>}
          </NativeSelect>
        </div>
        {strata.length > 0 ? (
          <ResearchTable
            label="跨 Seed 生成 EM"
            caption="严格生成 EM，以训练 seed 为单位。Sample SD 与 SEM 在 n 小于 2 时未定义。每个种子的分子与分母来自同一分层。"
            headers={["架构", "难度", "分布", "命中 / 样本（按 seed）", "n", "Mean (%)", "Sample SD (pp)", "SEM (pp)"]}
            rows={strata.map((row) => ({
              key: row.seeds.map((item) => item.runId).join("|") + `:${row.level}:${row.difficulty}:${row.seeds[0]?.sampleCount}`,
              cells: [
                row.variant,
                `${row.level} · ${row.difficulty}`,
                row.inDistribution ? "ID" : "OOD",
                row.seeds.map((item) => `s${item.seed} ${item.successCount}/${item.sampleCount}`).join(" · "),
                row.n,
                points(row.mean, 3),
                row.sampleSD === null ? "未定义" : points(row.sampleSD, 3),
                row.sem === null ? "未定义" : points(row.sem, 3),
              ],
            }))}
          />
        ) : (
          <p className="dim">此划分暂无可用的生成终点。</p>
        )}
      </section>
      <section className="stack" aria-labelledby={`${identity}-runs`}>
        <Heading id={`${identity}-runs`}>单 Run 明细</Heading>
        <div className="field">
          <label className="cn-label" htmlFor={`${identity}-run`}>
            查看 Run
          </label>
          <NativeSelect id={`${identity}-run`} value={run?.id ?? ""} onChange={(e) => setRunId(e.target.value)}>
            {bundle.runs.map((r) => (
              <option key={r.id} value={r.id}>
                {r.id} · {status[r.status]}
              </option>
            ))}
          </NativeSelect>
        </div>
        {run && <RunDetails key={run.id} run={run} bundle={bundle} />}
      </section>
      {study && <StudyLimitations Heading={Heading} study={study} task={task} />}
    </div>
  );
}

function StudyOverview({ Heading, inputs }: { Heading: ResultHeading; inputs: LoadedStudy["inputs"] }) {
  const o = studyIndex.overview;
  const pairs = Object.values(inputs.pairsByShard).flat();
  const roles = {
    primary: "主要有效配对",
    "secondary descriptive": "次要有效配对",
    "mechanism descriptive": "机制有效配对",
  } as const;
  const pairTotals = Object.entries(roles).map(([role, label]) => {
    const registered = pairs.filter((pair) => pair.role === role);
    return { k: label, v: `${registered.filter((pair) => pair.candidateBeforeRelease).length} / ${registered.length}` };
  });
  return (
    <div className="stack">
      <Heading>正式实验总览</Heading>
      <KV
        items={[
          {
            k: "计划 Run",
            v: count(o.plannedRuns),
            unit: `${studyIndex.memberships} 个分片成员，${studyIndex.reusedReferenceIds.length} 条复用 D`,
          },
          { k: "第 300 步有效终点", v: count(o.scoredEndpoints), unit: "第 81 条资源终止，保留第 150 步 checkpoint" },
          { k: "已提交优化器更新", v: count(o.optimizerUpdates) },
          { k: "累计处理位置", v: count(o.processedPositions) },
          { k: "完整矩阵训练 FLOPs 估算", v: count(o.trainDenseMatmulEstimate) },
          { k: "理论三角训练 FLOPs 估算", v: count(o.trainIdealCausalMatmulEstimate) },
          { k: "正式 Test 生成记录", v: count(o.testTraces) },
          ...pairTotals,
          { k: "最终资源账本", v: `${o.ledgerSeconds.toFixed(6)} s`, unit: `${o.ledgerEntries} 笔` },
        ]}
      />
      <p className="dim">真实参考模型 8,396,034 参数，已完成三步优化与恢复对照。正式矩阵均采用 smoke 尺度的配置。</p>
    </div>
  );
}

function fractions(rows: EvaluationCounts[]) {
  return rows.length ? rows.map((row) => `${row.level} · ${row.successCount}/${row.sampleCount}`).join("；") : "缺失";
}

function PairResults({ label, result }: { label: string; result: ContrastResult }) {
  const { contrast, pairs } = result;
  return (
    <div className="stack">
      <KV
        items={[
          { k: "Mean（百分点）", v: points(result.mean) },
          { k: "Sample SD（百分点）", v: result.sampleSD === null ? "未定义" : points(result.sampleSD) },
          { k: "SEM（百分点）", v: result.sem === null ? "未定义" : points(result.sem) },
          { k: "有效配对 n / 登记", v: `${result.n} / ${pairs.length}` },
        ]}
      />
      <ResearchTable
        label={label}
        caption="每列为严格生成的命中数/样本数。缺失或不匹配的终点不贡献配对差。"
        headers={["Seed", contrast.leftVariant, contrast.rightVariant, "差值（百分点）", "配对状态"]}
        rows={pairs.map((pair, i) => ({
          key: `${pair.seed}:${i}`,
          cells: [
            pair.seed,
            <>
              <div>{pair.left ?? "缺少 Run"}</div>
              <div>{fractions(pair.leftCounts)}</div>
            </>,
            <>
              <div>{pair.right ?? "缺少 Run"}</div>
              <div>{fractions(pair.rightCounts)}</div>
            </>,
            points(pair.difference),
            pair.exclusionReasons.length ? pair.exclusionReasons.join("；") : "有效",
          ],
        }))}
      />
    </div>
  );
}

function RunDetails({ run, bundle }: { run: StudyRun; bundle: ExperimentBundleV2 }) {
  const budget = run.budget.totals;
  const validation = run.final?.validation;
  const scope = run.runtime;
  return (
    <div className="stack">
      {run.status !== "completed" && (
        <Note tone="warn" title={`${status[run.status]} · 计划终点缺失`}>
          {run.reason}
        </Note>
      )}
      <KV
        items={[
          {
            k: "验证 NLL / 监督位置",
            v: number(validation?.loss),
            unit: validation ? `${number(validation.nllTotal)} / ${count(validation.supervisedPositions)}` : undefined,
          },
          { k: "验证 PPL", v: number(validation?.perplexity) },
          { k: "实际成功更新", v: `${budget.optimizerUpdates} / ${run.plan.steps}` },
          { k: "非 PAD / PAD", v: `${count(budget.nonPadPositions)} / ${count(budget.paddingPositions)}` },
          { k: "实测训练秒数 / 调用秒数", v: `${number(scope.trainDurationSec, 3)} / ${number(scope.runWallSec, 3)}` },
          { k: "处理 / 监督位置每秒", v: `${number(scope.processedPositionsPerSec, 1)} / ${number(scope.supervisedPositionsPerSec, 1)}` },
        ]}
      />
      {run.curve.length > 0 && (
        <LinePlot
          label="本 Run 损失曲线"
          xLabel="训练步数"
          yLabel="NLL"
          series={
            [
              { name: "训练 LM Loss", c: "l1", points: run.curve.map((row) => ({ x: row.step, y: row.lmLoss })) },
              {
                name: "Validation NLL",
                c: "l4",
                dashed: true,
                points: run.curve.filter((row) => row.valLoss !== null).map((row) => ({ x: row.step, y: row.valLoss })),
              },
            ].filter((line) => line.points.length > 0) as Parameters<typeof LinePlot>[0]["series"]
          }
        />
      )}
      {(["validation", "test"] as const).map((split) => {
        const rows = run.final?.evaluation.filter((row) => row.split === split) ?? [];
        const label = split === "test" ? "Test" : "Validation";
        return rows.length ? (
          <ResearchTable
            key={split}
            label={`${label} 逐层评估`}
            caption={`${label} · Prompt-only greedy 严格生成 EM；teacher-forced strict EM 为独立诊断，分母为各评估行实际样本数。`}
            headers={["分层", "分布", "严格生成 EM", "Teacher-forced EM"]}
            rows={rows.map((row) => ({
              key: `${row.level}:${row.difficulty}`,
              cells: [
                `${row.level} · ${row.difficulty}`,
                row.inDistribution ? "ID" : "OOD",
                `${row.successCount}/${row.sampleCount} · ${points(row.successCount / row.sampleCount, 3)}%`,
                `${row.teacherForcedSuccessCount}/${row.sampleCount} · ${points(row.teacherForcedSuccessCount / row.sampleCount, 3)}%`,
              ],
            }))}
          />
        ) : (
          <p key={split} className="dim">
            {label} 生成评估未测。
          </p>
        );
      })}
      <RoutingAndGates run={run} />
      <details>
        <summary>配置、环境与来源指纹</summary>
        <dl className="stack research-facts">
          {Object.entries({
            "来源提交（文件声明）": bundle.source.commit,
            工作树: bundle.source.dirty ? "dirty" : "clean",
            生成器: bundle.generator,
            数据协议: bundle.versions.dataProtocol,
            评估协议: bundle.versions.evaluationProtocol,
            模型配置: JSON.stringify(run.config),
            完整训练计划: JSON.stringify(run.plan),
            "预算参照 Run": run.matching.referenceRunId ?? "无",
            "计划误差（位置、参数、完整矩阵）": JSON.stringify(run.matching.plannedRelativeError),
            "实际误差（位置、参数、完整矩阵）": JSON.stringify(run.matching.actualRelativeError),
            "数据 / manifest": `${run.data.fingerprint} / ${run.data.manifestFingerprint}`,
            Tokenizer: run.data.tokenizerFingerprint,
            "评估 manifest": run.data.evalFingerprint,
            "Train / Validation / Test": `${run.data.trainFingerprint} / ${run.data.validationFingerprint} / ${run.data.testFingerprint}`,
            聚合所绑定的轨迹指纹: run.final?.traceFingerprint ?? "未测",
            运行环境: `${scope.platform} · ${scope.deviceName} · ${scope.dtype} · ${scope.threads} 线程 · PyTorch ${scope.torchVersion} · Python ${scope.pythonVersion}`,
            训练计时范围: scope.trainDurationScope,
            调用计时范围: scope.runWallScope,
            运行命令: scope.command,
            运行备注: run.notes || "无",
          }).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      </details>
    </div>
  );
}

function RoutingAndGates({ run }: { run: StudyRun }) {
  const { routing, gates } = run;
  return (
    <>
      {routing ? (
        <ResearchTable
          label="专家分发与路由负载"
          caption={`诊断样本共有 ${count(routing.processedPositions)} 个处理位置和 ${count(routing.validPositions)} 个有效位置。实际执行槽位包含 PAD；有效位置用于辅助负载。`}
          headers={["执行层", "各专家处理槽位", "各专家有效槽位", "有效位置平均路由概率", "辅助负载"]}
          rows={routing.rows.map((row) => ({
            key: row.layer,
            cells: [
              row.layer,
              row.processedCounts.join(" / "),
              row.validCounts.join(" / "),
              row.validMeanProbability.map((p) => number(p)).join(" / "),
              number(row.validBalanceLoss),
            ],
          }))}
        />
      ) : (
        <p className="dim">路由诊断{run.config.ffn === "dense" ? "不适用" : "未测"}。</p>
      )}
      {gates ? (
        <ResearchTable
          label="逐轮门控统计"
          caption={`每轮使用 ${count(gates.validPositions)} 个有效位置。β 的十个桶按 [0, 1] 等宽划分。`}
          headers={["轮次", "β 均值", "β 直方图（从低到高）"]}
          rows={gates.meanBeta.map((beta, i) => ({ key: String(i), cells: [i + 1, number(beta), gates.histogram[i]?.join(" / ")] }))}
        />
      ) : (
        <p className="dim">逐轮门控统计{run.config.gate === "fixed" ? "不适用" : "未测"}。</p>
      )}
    </>
  );
}

function StudyLimitations({ Heading, study, task }: { Heading: ResultHeading; study: LoadedStudy; task: string }) {
  return (
    <div className="stack">
      <Heading>规则基线与结论边界</Heading>
      {task === "vartrack" || task === "parens" ? (
        <ResearchTable
          label="正式 Test 规则基线"
          caption={
            task === "vartrack"
              ? "Vartrack 首个数字赋值与被引用数字根规则。当前任务允许数字根捷径，长度外推结果的适用范围是本合成任务。"
              : "Parens 左右括号计数规则。hard 含左右数量相等但前缀非法的负例。"
          }
          headers={["分层", "样本数", ...(task === "vartrack" ? ["首个数字赋值", "被引用数字根"] : ["左右括号计数"])]}
          rows={study.baselines[task].map((row) => ({
            key: JSON.stringify(row.key),
            cells: [
              row.key.join(" · "),
              row.sampleCount,
              ...(task === "vartrack"
                ? [`${row.firstNumeric}/${row.sampleCount}`, `${row.referencedRoot}/${row.sampleCount}`]
                : [`${row.countOnly}/${row.sampleCount}`]),
            ],
          }))}
        />
      ) : (
        <p className="dim">本分片未登记规则基线。</p>
      )}
      <p>
        结果适用于预注册的合成任务、模型容量和训练设置。Vartrack
        的数字根基线表明，这组结果不足以证明通用多跳推理。正式研究保留负结果及资源终止的缺失终点。
      </p>
      <details>
        <summary>冻结来源与验收索引</summary>
        <dl className="stack research-facts">
          {Object.entries({
            "Release commit": studyIndex.release.commit,
            "Git Tree": studyIndex.release.tree,
            "最终归档 SHA-256": studyIndex.release.archiveSha256,
            "只读补充归档 SHA-256": studyIndex.release.readOnlyArchiveSha256,
            "正式 manifest SHA-256": studyIndex.release.manifestSha256,
            "最终资源账本 SHA-256": studyIndex.release.ledgerSha256,
          }).map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <a href={studyIndex.release.ci}>03-C 固定候选 CI</a>
      </details>
    </div>
  );
}

function ResearchTable({
  label,
  caption,
  headers,
  rows,
}: {
  label: string;
  caption: string;
  headers: string[];
  rows: { key: string; cells: ReactNode[] }[];
}) {
  return (
    <ScrollRegion label={label} className="tbl sticky-first research-table">
      <table aria-label={label}>
        <caption>{caption}</caption>
        <thead>
          <tr>
            {headers.map((header) => (
              <th key={header} scope="col">
                {header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, cells }) => (
            <tr key={key}>
              {cells.map((cell, i) =>
                i === 0 ? (
                  <th key={i} scope="row">
                    {cell}
                  </th>
                ) : (
                  <td key={i}>{cell}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}
