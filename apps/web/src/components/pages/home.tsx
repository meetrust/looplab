import { Link } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Clock,
  Cpu,
  FlaskConical,
  History,
  Lightbulb,
  RotateCcw,
  X,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Atlas } from "@/components/shell/atlas";
import { pts } from "@/components/quiz/checkpoint";
import { QuestionCard } from "@/components/quiz/question-card";
import { NumberRoll } from "@/components/ts/number-roll";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { colorVar, Eyebrow, Figure, IconTile, Note, SectionHead, StatusChip } from "@/components/ts/primitives";
import { LAB_ICON, LESSON_ICON } from "@/components/ts/topic-icons";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DIAGNOSTIC, itemById } from "@/content/items";
import { DIAG_TOPICS, diagnosticSequence, type FirstResult, TOPIC_VERDICT_NAME, topicVerdict } from "@/content/items/diagnostic";
import { byLevel, LEVELS, latestRun } from "@/content/items/checkpoint";
import { dayLabel, reviewStats } from "@/content/items/review";
import { LEVEL_NAME } from "@/content/items/types";
import { LABS } from "@/content/labs";
import { LESSONS, lessonById, totalMinutes } from "@/content/lessons";
import { getProgress, itemRecord, lessonMastery, type Progress, resetProgress, useProgress, wasReset } from "@/lib/progress";
import { ParamFlowFigure } from "./param-flow";
import { referenceStages } from "./reference-stages";

const pad = (n: number) => String(n).padStart(2, "0");
const fmt = (n: number) => n.toLocaleString("en-US");
/** 课程标题“主题：要点”里冒号后的要点；首页卡片用 short 做标题、要点做副标题 */
const topicsOf = (title: string) => title.split("：").slice(1).join("：") || title;

function lessonStats(p: Progress, id: string) {
  const l = lessonById(id)!;
  const read = (p.reading[id] ?? []).length;
  const m = lessonMastery(p, id);
  const crit = l.criteria.filter((c) => m.criteria[c.id]).length;
  const run = latestRun(p, id);
  return {
    read,
    readPct: Math.round((read / l.sections.length) * 100),
    crit,
    critPct: Math.round((crit / l.criteria.length) * 100),
    run,
    /** 关卡得分百分比；没做过关卡时为 null（掌握度只看证据，自评单独显示） */
    cpPct: run ? Math.round((run.points / run.max) * 100) : null,
  };
}

export function HomePage() {
  const p = useProgress();
  const last = p.last ? lessonById(p.last.lesson) : undefined;
  const start = last ?? lessonById("day1") ?? LESSONS[0]!;
  return (
    <Atlas bg="home">
      <section className="hero" aria-labelledby="home-title">
        <div className="page-head hero-text">
          <Eyebrow>INTERACTIVE LLM ENGINEERING LAB</Eyebrow>
          <h1 id="home-title" className="hero-title">
            <span className="nw">七天，</span>
            <span className="nw">从张量到</span> <span className="accent nw">Loop-MoE</span>
          </h1>
          <p className="lede">
            从一个空白代码文件出发，推导、实现并训练一个约 1M–10M 参数的 Decoder-only MoE + Loop
            Transformer。实验室里的数字全部在浏览器本地实时计算。
          </p>
          <ol className="rhythm" aria-label="每一课的七个阶段">
            {["直觉", "推导", "形状", "代码", "实验", "独立实现", "验收"].map((s, i) => (
              <li key={s}>
                <span className="n">{i + 1}</span>
                {s}
              </li>
            ))}
          </ol>
          <div className="btn-row">
            <Link className="btn video" to="/learn/$lessonId" params={{ lessonId: start.id }}>
              <span className="ic">
                <ArrowRight className="i" aria-hidden="true" />
              </span>
              <span className="lbl">
                {last ? `继续学习：${start.short}` : `从 ${start.eyebrow.split(" · ")[0]} 开始`}
                <small>{start.title}</small>
              </span>
            </Link>
            <a className="btn" href="#diagnostic">
              <span className="ic">
                <Lightbulb className="i" aria-hidden="true" />
              </span>
              <span className="lbl">
                先做预备诊断
                <small>{`${DIAG_TOPICS.length}–${DIAGNOSTIC.length} 题 · 约 10 分钟`}</small>
              </span>
            </a>
          </div>
          <ReviewCue p={p} />
        </div>
        <ParamFlowFigure />
        <KpiRow p={p} />
      </section>

      <section aria-labelledby="path-h">
        <SectionHead
          variant="big"
          idx="01"
          meta="ROADMAP"
          title="课程路径"
          sub="任意一课都可以直接进入。三条进度分别是浏览、关卡测验得分与能力自评：只有关卡是作答证据，三者互不替代。"
          id="path-h"
        />
        <ol className="path">
          {LESSONS.map((l) => {
            const s = lessonStats(p, l.id);
            const Icon = LESSON_ICON[l.id]!;
            return (
              <li key={l.id} style={{ display: "contents" }}>
                <Link
                  to="/learn/$lessonId"
                  params={{ lessonId: l.id }}
                  className="path-item"
                  style={colorVar(l.c)}
                  data-current={last?.id === l.id}
                >
                  <span className="path-top">
                    <IconTile icon={Icon} c={l.c} />
                    <span className="day">
                      {l.optional ? "PREP · 可选" : `DAY ${l.day}`}
                      {last?.id === l.id ? " · 上次学到这里" : ""}
                    </span>
                    <span className="hrs">
                      <Clock className="i" aria-hidden="true" />
                      {(l.minutes / 60).toFixed(1)} h
                    </span>
                  </span>
                  <h3>{l.short}</h3>
                  <p>{topicsOf(l.title)}</p>
                  <span className="two-meters">
                    <span>浏览</span>
                    <span className="meter" role="img" aria-label={`浏览 ${s.read} / ${l.sections.length} 节`}>
                      <span style={{ "--v": s.readPct } as React.CSSProperties} />
                    </span>
                    <span className="num">{s.readPct}%</span>
                    <span>关卡</span>
                    <span
                      className="meter"
                      role="img"
                      aria-label={s.run ? `关卡得分 ${pts(s.run.points)} / ${s.run.max}` : "关卡未做"}
                      style={{ "--c": "var(--good)" } as React.CSSProperties}
                    >
                      <span style={{ "--v": s.cpPct ?? 0 } as React.CSSProperties} />
                    </span>
                    <span className="num">{s.cpPct === null ? "未做" : `${s.cpPct}%`}</span>
                    <span>自评</span>
                    <span
                      className="meter"
                      role="img"
                      aria-label={`能力自评 ${s.crit} / ${l.criteria.length} 项`}
                      style={{ "--c": "var(--l0)" } as React.CSSProperties}
                    >
                      <span style={{ "--v": s.critPct } as React.CSSProperties} />
                    </span>
                    <span className="num">{s.critPct}%</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
      </section>

      <Diagnostic />

      <section aria-labelledby="labs-h">
        <SectionHead
          variant="big"
          idx="03"
          meta="LABS"
          title="实验室"
          sub="八个实验共享同一个确定性数学引擎（@looplab/core），与 Python 参考实现用同一组 fixtures 交叉核验。"
          id="labs-h"
        />
        <ul className="lab-grid4">
          {LABS.map((lab) => (
            <li key={lab.id} style={{ display: "contents" }}>
              <Link to="/lab/$experimentId" params={{ experimentId: lab.id }} className="lab-card" style={colorVar(lab.c)}>
                <span className="lab-top">
                  <IconTile icon={LAB_ICON[lab.id]} c={lab.c} />
                  <span className="no">{pad(lab.no)}</span>
                </span>
                <h3>{lab.title}</h3>
                <p>{lab.goal}</p>
                <span className="meta">
                  <span className="tk" style={colorVar(lab.c)}>
                    {lab.eyebrow}
                  </span>
                  {p.labs[lab.id] && <StatusChip tone="ok">打开过</StatusChip>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <ProgressAdmin />
    </Atlas>
  );
}

/** 首屏四个指标：结构一致（图标眉题、数字、说明、迷你图、注脚），高度一致；迷你图入场时从左生长。 */
function KpiRow({ p }: { p: Progress }) {
  const stats = LESSONS.map((l) => ({ l, ...lessonStats(p, l.id) }));
  const tested = stats.filter((s) => s.run).length;
  const totalMin = totalMinutes();
  const readMin = stats.reduce((a, s) => a + (s.l.minutes * s.readPct) / 100, 0);
  const opened = LABS.filter((lab) => p.labs[lab.id]).length;
  const { stages, stored } = referenceStages();
  let i = 0;
  const seq = () => ({ "--i": i++ }) as React.CSSProperties;
  return (
    <ul className="kpis" aria-label="课程概览">
      <li className="stat kpi">
        <span className="kpi-k">
          <BookOpen className="i" aria-hidden="true" />
          COURSE
        </span>
        <b>{`${LESSONS.filter((l) => !l.optional).length} + 1`}</b>
        <span className="kpi-l">天课程 + 可选预备模块</span>
        <span
          className="kpi-fig kpi-pips"
          role="img"
          aria-label={`关卡得分：${stats.map((s) => `${s.l.optional ? "预备" : `Day ${s.l.day}`} ${s.cpPct === null ? "未做" : `${s.cpPct}%`}`).join("，")}`}
        >
          {stats.map((s) => (
            <span key={s.l.id} className="kpi-seg" style={{ ...colorVar(s.l.c), ...seq() }}>
              <span style={{ "--v": s.cpPct ?? 0 } as React.CSSProperties} />
            </span>
          ))}
        </span>
        <span className="kpi-c">{`完成关卡 ${tested} / ${LESSONS.length} 课`}</span>
      </li>
      <li className="stat kpi">
        <span className="kpi-k">
          <Clock className="i" aria-hidden="true" />
          TIME
        </span>
        <b>{`≈ ${(totalMin / 60).toFixed(0)} h`}</b>
        <span className="kpi-l">有效学习时间（设计目标）</span>
        <span
          className="kpi-fig kpi-track"
          role="img"
          aria-label={`各课时长与浏览进度：${stats.map((s) => `${s.l.optional ? "预备" : `Day ${s.l.day}`} ${(s.l.minutes / 60).toFixed(1)} 小时，已浏览 ${s.readPct}%`).join("；")}`}
        >
          {stats.map((s) => (
            <span key={s.l.id} className="kpi-seg" style={{ ...colorVar(s.l.c), ...seq(), flexGrow: s.l.minutes }}>
              <span style={{ "--v": s.readPct } as React.CSSProperties} />
            </span>
          ))}
        </span>
        <span className="kpi-c">
          按已读小节折算 ≈ <NumberRoll value={(readMin / 60).toFixed(1)} /> h
        </span>
      </li>
      <li className="stat kpi">
        <span className="kpi-k">
          <FlaskConical className="i" aria-hidden="true" />
          LABS
        </span>
        <b>{LABS.length}</b>
        <span className="kpi-l">个实时计算的交互实验</span>
        <span
          className="kpi-fig kpi-pips"
          role="img"
          aria-label={`打开过的实验：${
            LABS.filter((lab) => p.labs[lab.id])
              .map((lab) => lab.title)
              .join("，") || "暂无"
          }`}
        >
          {LABS.map((lab) => (
            <span key={lab.id} className="kpi-seg" style={{ ...colorVar(lab.c), ...seq() }}>
              <span style={{ "--v": p.labs[lab.id] ? 100 : 0 } as React.CSSProperties} />
            </span>
          ))}
        </span>
        <span className="kpi-c">{`打开过 ${opened} / ${LABS.length} 个实验页`}</span>
      </li>
      <li className="stat kpi">
        <span className="kpi-k">
          <Cpu className="i" aria-hidden="true" />
          PARAMS
        </span>
        <b>{fmt(stored)}</b>
        <span className="kpi-l">参考模型参数（PyTorch 计数）</span>
        <span
          className="kpi-fig kpi-stack"
          role="img"
          aria-label={`参数构成：${stages.map((s) => `${s.name} ${fmt(s.stored)}`).join("，")}`}
        >
          {stages.map((s) => (
            <span key={s.id} className="kpi-seg" style={{ ...colorVar(s.c), ...seq(), flexGrow: s.stored }}>
              <span style={{ "--v": 100 } as React.CSSProperties} />
            </span>
          ))}
        </span>
        <span className="kpi-c">五段之和，分段见 FIG.01</span>
      </li>
    </ul>
  );
}

function Diagnostic() {
  const p = useProgress();
  const result: FirstResult = (id) => {
    const a = p.items[id]?.attempts[0];
    return a ? { first: a.correct } : null;
  };
  const seq = diagnosticSequence(result);
  const verdicts = DIAG_TOPICS.map((t) => ({ t, v: topicVerdict(t, result) }));
  const mastered = verdicts.filter((x) => x.v === "mastered").length;
  const decided = verdicts.filter((x) => x.v !== "open" && x.v !== "pending").length;
  const suggest = [
    ...new Set(
      verdicts.flatMap(({ t, v }) =>
        v === "gap" ? [itemById(t.probe)!.lesson, itemById(t.main)!.lesson] : v === "slip" ? [itemById(t.main)!.lesson] : [],
      ),
    ),
  ];

  // 打开页面时停在第一道未答的题；之后只由用户切换（StepFlow：前进从右进入、后退从左进入，焦点移到新题）
  const [cur, setCur] = useState(0);
  const [dir, setDir] = useState<"fwd" | "back" | null>(null);
  const legendRef = useRef<HTMLLegendElement>(null);
  useEffect(() => {
    const g = getProgress();
    const first = diagnosticSequence((id) => {
      const a = g.items[id]?.attempts[0];
      return a ? { first: a.correct } : null;
    }).findIndex((st) => (g.items[st.id]?.attempts.length ?? 0) === 0);
    if (first > 0) setCur(first);
  }, []);
  useEffect(() => {
    if (dir) legendRef.current?.focus({ preventScroll: true });
  }, [cur, dir]);
  const at = Math.min(cur, seq.length - 1);
  const go = (n: number) => {
    if (n === at || n < 0 || n >= seq.length) return;
    setDir(n > at ? "fwd" : "back");
    setCur(n);
  };

  const step = seq[at]!;
  const q = itemById(step.id)!;
  const state = (id: string) => {
    const a = p.items[id]?.attempts.at(-1);
    return !a ? "open" : a.correct ? "right" : "wrong";
  };
  return (
    <section id="diagnostic" aria-labelledby="diag-h">
      <SectionHead
        variant="big"
        idx="02"
        meta="DIAGNOSTIC"
        title="预备知识诊断"
        sub="6 个主题，每个主题先做一道主题题；答错时再追问一道更基础的题，分清“没学过”和“细节没吃透”。不计入课程成绩。"
        id="diag-h"
      />
      <div className="diag">
        <div className="diag-main">
          <ol className="diag-rail" aria-label="题目">
            {seq.map((st, i) => {
              const s = state(st.id);
              const it = itemById(st.id)!;
              return (
                <li key={st.id}>
                  <button
                    type="button"
                    className="diag-pip"
                    data-state={s}
                    data-role={st.role}
                    aria-current={i === at ? "step" : undefined}
                    aria-label={`第 ${i + 1} 题${st.role === "probe" ? "（追问）" : ""}：${it.topic}，${s === "open" ? "未作答" : s === "right" ? "回答正确" : "回答不对"}`}
                    onClick={() => go(i)}
                  >
                    {s === "right" && <Check className="i" aria-hidden="true" />}
                    {s === "wrong" && <X className="i" aria-hidden="true" />}
                    {`Q${pad(i + 1)}`}
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="step-view">
            <div key={q.id} className="step-pane" data-dir={dir ?? undefined}>
              <QuestionCard
                id={q.id}
                legendRef={legendRef}
                chip={
                  <span className="k-chip" style={{ "--c": step.role === "probe" ? "var(--l3)" : "var(--l1)" } as React.CSSProperties}>
                    {`Q${pad(at + 1)} · ${step.role === "probe" ? "追问 · " : ""}${step.role === "probe" ? q.topic : step.topic.name}`}
                  </span>
                }
              />
            </div>
          </div>
          <div className="btn-row between">
            <span className="dim mono step-count">{`${at + 1} / ${seq.length}`}</span>
            <span className="btn-row">
              <Button size="sm" disabled={at === 0} onClick={() => go(at - 1)}>
                <ChevronLeft aria-hidden="true" />
                上一题
              </Button>
              <Button size="sm" disabled={at === seq.length - 1} onClick={() => go(at + 1)}>
                下一题
                <ChevronRight aria-hidden="true" />
              </Button>
            </span>
          </div>
        </div>
        <div className="card diag-side" role="status" aria-labelledby="diag-result-h">
          <span className="row">
            <IconTile icon={ClipboardCheck} c="l1" />
            <h3 id="diag-result-h">诊断结果</h3>
          </span>
          <span className="diag-score">
            <b>
              <NumberRoll value={String(mastered)} />
            </b>
            <span>{`/ ${DIAG_TOPICS.length} 个主题已掌握 · 已有结论 ${decided} 个`}</span>
          </span>
          <ul className="diag-topics">
            {verdicts.map(({ t, v }) => (
              <li key={t.id} data-verdict={v}>
                <span>{t.name}</span>
                <StatusChip tone={v === "mastered" ? "ok" : v === "gap" ? "bad" : v === "slip" || v === "pending" ? "v" : "no"}>
                  {TOPIC_VERDICT_NAME[v]}
                </StatusChip>
              </li>
            ))}
          </ul>
          <p>
            {decided === DIAG_TOPICS.length && mastered === DIAG_TOPICS.length
              ? "预备知识齐全，可以直接从 Day 1 开始。"
              : suggest.length > 0
                ? "“基础没学过”的主题先读预备或对应课程；“细节没吃透”的主题回看下面的课程后再重答。"
                : "答完全部主题后，这里会给出建议先读的课程。"}
          </p>
          {suggest.length > 0 && (
            <div className="btn-row">
              {suggest.map((id) => {
                const l = lessonById(id);
                return l ? (
                  <Link key={id} className="act" to="/learn/$lessonId" params={{ lessonId: id }}>
                    {`先复习：${l.short}`}
                  </Link>
                ) : null;
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

function ProgressAdmin() {
  const p = useProgress();
  const [reset, setReset] = useState(false);
  useEffect(() => setReset(wasReset()), []);
  const reading = Object.values(p.reading).reduce((a, s) => a + s.length, 0);
  return (
    <section aria-labelledby="admin-h">
      <SectionHead
        variant="big"
        idx="04"
        meta="PROGRESS"
        title="学习记录"
        sub="只保存在这台设备的浏览器里（localStorage），不需要登录，也不会上传。"
        id="admin-h"
      />
      {/* 热力格与管理卡片是两块独立表面：由共同的 .stack.lg 提供 sp-5，不给图或卡片加外边距 */}
      <div className="stack lg" data-ts-gap="sp-5">
        <MasteryHeat p={p} />
        <div className="card" data-ts-surface="card">
          {reset && (
            <Note tone="warn" title="旧记录无法读取，已重新开始">
              原始数据已备份到 localStorage 的 looplab:progress:backup。
            </Note>
          )}
          <div className="row">
            <StatusChip tone="no">{`已读 ${reading} 节`}</StatusChip>
            <StatusChip tone="no">{`诊断作答 ${DIAGNOSTIC.filter((q) => itemRecord(p, q.id).attempts.length > 0).length} 题`}</StatusChip>
            <StatusChip tone="no">{`答题 ${Object.values(p.items).reduce((a, r) => a + r.attempts.length, 0)} 次`}</StatusChip>
            {Object.values(p.review).some((r) => r.flagged) && (
              <StatusChip tone="bad">{`误区 ${Object.values(p.review).filter((r) => r.flagged).length} 个`}</StatusChip>
            )}
            <StatusChip tone="no">{`完成关卡 ${LESSONS.reduce((a, l) => a + (p.checkpoints[l.id]?.runs.length ?? 0), 0)} 次`}</StatusChip>
            <StatusChip tone="no">{`打开实验 ${Object.keys(p.labs).length} 个`}</StatusChip>
            <span className="dim" style={{ fontSize: "var(--fs-xs)" }}>
              最后更新 {p.updatedAt === new Date(0).toISOString() ? "暂无记录" : new Date(p.updatedAt).toLocaleString("zh-CN")}
            </span>
          </div>
          <div className="card-foot">
            <AlertDialog>
              <AlertDialogTrigger render={<Button variant="danger" />}>
                <RotateCcw aria-hidden="true" />
                清除全部学习记录
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogTitle>清除全部学习记录？</AlertDialogTitle>
                <AlertDialogDescription>
                  浏览进度、能力自评、全部答题记录、关卡成绩与复习队列、打开过的实验和独立复现的自评分都会删除，且无法恢复。
                </AlertDialogDescription>
                <AlertDialogFooter>
                  <AlertDialogClose render={<Button variant="ghost" />}>取消</AlertDialogClose>
                  <AlertDialogClose render={<Button variant="danger" />} onClick={() => resetProgress()}>
                    删除全部记录
                  </AlertDialogClose>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        </div>
      </div>
    </section>
  );
}

/** 热力格分档：≥ 90% 绿、≥ 70% 蓝、≥ 40% 黄、> 0 橙、0 红；没做过关卡的课为空 */
const HEAT_BINS = [
  { min: 90, cls: "h2", name: "≥ 90%" },
  { min: 70, cls: "h1", name: "70–89%" },
  { min: 40, cls: "h3", name: "40–69%" },
  { min: 1, cls: "h4", name: "1–39%" },
  { min: 0, cls: "h5", name: "0" },
];
const heatClass = (pct: number) => HEAT_BINS.find((b) => pct >= b.min)!.cls;

/**
 * 掌握度热力格（8 课 × 4 级）：每格是最近一次关卡在这一难度级的得分比例。
 * 颜色只是辅助，每格都写出分数；没做过关卡的课显示“—”。
 */
function MasteryHeat({ p }: { p: Progress }) {
  const rows = LESSONS.map((l) => {
    const run = latestRun(p, l.id);
    return { l, run, levels: run ? byLevel(run) : null };
  });
  const done = rows.filter((r) => r.run).length;
  return (
    <Figure
      fig="FIG.02"
      title="掌握度热力格"
      hint={done ? `最近一次关卡，按难度级拆开 · 已完成 ${done} / ${LESSONS.length} 课` : "每课末尾做一次关卡测验后，这里按难度级显示得分"}
      labelledBy="heat-cap"
      foot={
        <ul className="fig-key mastery-key" aria-label="颜色分档">
          {HEAT_BINS.map((b) => (
            <li key={b.cls}>
              <i className={b.cls} aria-hidden="true" />
              <span>{b.name}</span>
            </li>
          ))}
          <li>
            <i className="heat-none" aria-hidden="true" />
            <span>未做</span>
          </li>
        </ul>
      }
    >
      <ScrollRegion className="tbl heat mastery-heat" label="掌握度热力格">
        <table>
          <thead>
            <tr>
              <th scope="col">课程</th>
              {LEVELS.map((lv) => (
                <th key={lv} scope="col">{`L${lv} · ${LEVEL_NAME[lv]}`}</th>
              ))}
              <th scope="col">合计</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ l, run, levels }) => (
              <tr key={l.id}>
                <th scope="row" style={colorVar(l.c)}>
                  <Link to="/learn/$lessonId" params={{ lessonId: l.id }} hash="s-checkpoint">
                    {l.optional ? "预备" : `Day ${l.day}`}
                  </Link>
                  <small>{l.short}</small>
                </th>
                {LEVELS.map((lv) => {
                  const c = levels?.[lv];
                  if (!c || c.max === 0)
                    return (
                      <td key={lv} className="h heat-none">
                        —
                      </td>
                    );
                  const pct = Math.round((c.points / c.max) * 100);
                  return (
                    <td key={lv} className={`h ${heatClass(pct)}`}>
                      {`${pct}%`}
                      <small>{`${pts(c.points)} / ${c.max} 分`}</small>
                    </td>
                  );
                })}
                <td className="num">{run ? `${pts(run.points)} / ${run.max}` : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </ScrollRegion>
    </Figure>
  );
}

/** 首页的复习提醒：今天有到期的题时给出入口；没有到期但队列不空时只说下一次在哪天 */
function ReviewCue({ p }: { p: Progress }) {
  const s = reviewStats(p.review);
  if (s.total === 0) return null;
  return (
    <div className="review-cue" data-due={s.due > 0 || undefined}>
      <History className="i" aria-hidden="true" />
      <p>
        {s.due > 0 ? (
          <>
            <b>{`今天要复习 ${s.due} 题`}</b>
            {s.flagged > 0 ? `，其中 ${s.flagged} 题是有把握却答错的误区` : ""}
          </>
        ) : (
          <>今天没有到期的复习{s.next ? `，下一次是${dayLabel(s.next.day)}（${s.next.count} 题）` : ""}</>
        )}
      </p>
      <Link className="act" to="/review">
        <ArrowRight aria-hidden="true" />
        {s.due > 0 ? "开始复习" : "查看复习队列"}
      </Link>
    </div>
  );
}
