import { ChevronLeft, ChevronRight, ClipboardCheck, Flag, Play, RotateCcw } from "lucide-react";
import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";
import { Inline } from "@/components/ts/inline";
import { NumberRoll } from "@/components/ts/number-roll";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { IconTile, StatusChip } from "@/components/ts/primitives";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { itemById, itemsOfLesson } from "@/content/items";
import {
  byLesson,
  byLevel,
  checkpointItems,
  itemSeed,
  LEVELS,
  maxPoints,
  misconceptionsOf,
  POINTS,
  scoreSet,
} from "@/content/items/checkpoint";
import { EXAM_KEY, EXAM_WEIGHT, examItems } from "@/content/items/exam";
import { gradeItem, isComplete } from "@/content/items/grade";
import { type Answer, type Confidence, type Item, LEVEL_NAME } from "@/content/items/types";
import { LESSONS } from "@/content/lessons";
import {
  type CheckpointRun,
  checkpointRecord,
  getProgress,
  saveCheckpointAnswer,
  startCheckpoint,
  submitCheckpoint,
  useProgress,
} from "@/lib/progress";
import { AnswerArea, emptyAnswer } from "./answer-area";
import { FeedbackBody, MisconceptionCard } from "./feedback";
import { CardHead, ConfidenceGroup, pickByDigit, questionOf } from "./question-card";

const pad = (n: number) => String(n).padStart(2, "0");
/** 分数最多保留 1 位小数：12、10.5 */
export const pts = (n: number) => String(Math.round(n * 10) / 10);

/** 一组限时外的测验：关卡（每课 8 题）与期末测验（16 题）共用同一套作答、交卷与结果界面 */
export interface QuizSet {
  /** 学习记录里的键：课程 id，或期末测验的 EXAM_KEY */
  key: string;
  /** 这次测验的题目（期末测验按种子轮换 L3 题） */
  items: (runSeed: number) => Item[];
  /** “关卡”“期末测验” */
  name: string;
  breakdown: "level" | "lesson";
}

/**
 * 每课末尾的关卡测验：本课 8 道题，换一组数字，不给提示，每题只答一次，交卷后统一给反馈。
 * 不计时，也不锁住下一课；结果按难度级与误区拆开显示，并进入首页的掌握度热力格。
 */
export function Checkpoint({ lesson }: { lesson: string }) {
  const items = checkpointItems(lesson, 0);
  const bank = itemsOfLesson(lesson).length;
  return (
    <QuizRunner
      set={{ key: lesson, items: (seed) => checkpointItems(lesson, seed), name: "关卡", breakdown: "level" }}
      title={`本课关卡 · ${items.length} 题`}
      specs={[
        [`满分 ${maxPoints(items)}`, `L1–L4 每题 ${LEVELS.map((l) => POINTS[l]).join(" / ")} 分`],
        ["不给提示", "每题只答一次"],
        ["交卷后", "统一给出反馈"],
        ["不计时", "也不锁课程"],
      ]}
      note={`题目与课内练习同源，但会换一组数字、打乱选项${bank > items.length ? `；本课题库有 ${bank} 题，每次按难度配比抽 ${items.length} 题` : ""}。答案随作答自动保存，中途离开再回来可以接着做。`}
      startLabel="开始关卡"
    />
  );
}

/**
 * 期末测验：16 道题，每课一道 L3 分析题 + 一道 L4 迁移题，换一组数字。
 * 得分按比例折算为评估页 100 分中的 30 分；其余 70 分来自评分规则自评。
 */
export function FinalExam() {
  const sample = examItems(0);
  return (
    <QuizRunner
      set={{ key: EXAM_KEY, items: examItems, name: "期末测验", breakdown: "lesson" }}
      title={`期末测验 · ${sample.length} 题`}
      specs={[
        [`满分 ${maxPoints(sample)}`, `折算为评估页的 ${EXAM_WEIGHT} 分`],
        ["每课 2 题", "L3 分析 + L4 迁移"],
        ["不给提示", "交卷后统一反馈"],
        ["不计时", "可以重考，按最近一次计分"],
      ]}
      note="题目来自各课题库，数字由这次测验重新生成，L3 题在两道之间轮换。答案随作答自动保存。"
      startLabel="开始期末测验"
    />
  );
}

function QuizRunner({
  set,
  title,
  specs,
  note,
  startLabel,
}: {
  set: QuizSet;
  title: string;
  specs: [string, string][];
  note: string;
  startLabel: string;
}) {
  const p = useProgress();
  const rec = checkpointRecord(p, set.key);
  const last = rec.runs.at(-1);
  if (rec.draft) return <ExamFlow set={set} />;
  if (last) return <Results set={set} run={last} runs={rec.runs} />;
  return (
    <div className="card cp-intro">
      <span className="row">
        <IconTile icon={ClipboardCheck} c="l1" />
        <h3>{title}</h3>
      </span>
      <ul className="cp-specs">
        {specs.map(([b, t]) => (
          <li key={b}>
            <b>{b}</b>
            {t}
          </li>
        ))}
      </ul>
      <p className="blk-p">{note}</p>
      <div className="btn-row">
        <Button variant="primary" onClick={() => startCheckpoint(set.key)}>
          <Play aria-hidden="true" />
          {startLabel}
        </Button>
      </div>
    </div>
  );
}

function ExamFlow({ set }: { set: QuizSet }) {
  const p = useProgress();
  const draft = checkpointRecord(p, set.key).draft!;
  const items = set.items(draft.seed);
  const [cur, setCur] = useState(0);
  const [dir, setDir] = useState<"fwd" | "back" | null>(null);
  const legendRef = useRef<HTMLLegendElement>(null);
  const done = (it: Item) => {
    const a = draft.answers[it.id];
    return Boolean(a && a.confidence && isComplete(it, a.answer));
  };
  const left = items.filter((it) => !done(it)).length;

  useEffect(() => {
    const first = items.findIndex((it) => !getProgress().checkpoints[set.key]?.draft?.answers[it.id]);
    if (first > 0) setCur(first);
  }, [set.key]);
  useEffect(() => {
    if (dir) legendRef.current?.focus({ preventScroll: true });
  }, [cur, dir]);

  const go = (n: number) => {
    if (n === cur || n < 0 || n >= items.length) return;
    setDir(n > cur ? "fwd" : "back");
    setCur(n);
  };
  const submit = () => {
    if (left > 0) return;
    const g = getProgress();
    const d = g.checkpoints[set.key]?.draft;
    if (!d) return;
    const { run, review } = scoreSet(set.items(d.seed), d.seed, d.answers, new Date(), g.review);
    submitCheckpoint(set.key, run, review);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (e.altKey || e.ctrlKey || e.metaKey || t.tagName === "INPUT") return;
    if (e.key === "n" || e.key === "N") {
      e.preventDefault();
      go(cur + 1);
    }
  };

  const it = items[cur]!;
  const seed = itemSeed(draft.seed, cur);
  return (
    <div className="cp" onKeyDown={onKeyDown}>
      <ol className="diag-rail" aria-label={`${set.name}题目`}>
        {items.map((x, i) => {
          const ok = done(x);
          return (
            <li key={x.id}>
              <button
                type="button"
                className="diag-pip"
                data-state={ok ? "done" : "open"}
                aria-current={i === cur ? "step" : undefined}
                aria-label={`第 ${i + 1} 题：${x.topic}，${ok ? "已作答" : "未作答"}`}
                onClick={() => go(i)}
              >
                {`Q${pad(i + 1)}`}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="step-view">
        <div key={`${draft.seed}-${it.id}`} className="step-pane" data-dir={dir ?? undefined}>
          <ExamCard setKey={set.key} item={it} seed={seed} index={cur} value={draft.answers[it.id]} legendRef={legendRef} />
        </div>
      </div>
      <div className="btn-row between">
        <span className="dim mono step-count">{`${cur + 1} / ${items.length}`}</span>
        <span className="btn-row">
          <Button size="sm" disabled={cur === 0} onClick={() => go(cur - 1)}>
            <ChevronLeft aria-hidden="true" />
            上一题
          </Button>
          <Button size="sm" disabled={cur === items.length - 1} onClick={() => go(cur + 1)}>
            下一题
            <ChevronRight aria-hidden="true" />
          </Button>
        </span>
      </div>
      <div className="cp-submit">
        <span className="qcard-need" role="status">
          {left > 0 ? `还有 ${left} 题没答完或没选信心` : "全部作答完毕，可以交卷"}
        </span>
        <Button variant="primary" disabled={left > 0} onClick={submit}>
          <Flag aria-hidden="true" />
          交卷并查看结果
        </Button>
      </div>
    </div>
  );
}

function ExamCard({
  setKey,
  item,
  seed,
  index,
  value,
  legendRef,
}: {
  setKey: string;
  item: Item;
  seed: number;
  index: number;
  value: { answer: Answer; confidence: Confidence | null } | undefined;
  legendRef: React.Ref<HTMLLegendElement>;
}) {
  const uid = useId();
  const answer = value?.answer.kind === item.kind ? value.answer : emptyAnswer(item, seed);
  const conf = value?.confidence ?? null;
  const save = (a: Answer, c: Confidence | null) => saveCheckpointAnswer(setKey, item.id, a, c);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    const t = e.target as HTMLElement;
    if (e.altKey || e.ctrlKey || e.metaKey || t.tagName === "INPUT") return;
    if (/^[1-9]$/.test(e.key)) {
      const next = pickByDigit(item, seed, answer, Number(e.key) - 1);
      if (next) {
        e.preventDefault();
        save(next, conf);
      }
    }
  };
  return (
    <section className="qcard" aria-labelledby={`${uid}-q`} data-state="exam" onKeyDown={onKeyDown}>
      <CardHead
        item={item}
        chip={
          <span className="k-chip" style={{ "--c": "var(--l1)" } as React.CSSProperties}>
            {`Q${pad(index + 1)} · ${item.topic}`}
          </span>
        }
        note={<span className="qcard-attempt">{`${POINTS[item.level]} 分`}</span>}
      />
      <form className="qcard-form" onSubmit={(e) => e.preventDefault()}>
        <fieldset>
          <legend id={`${uid}-q`} ref={legendRef} tabIndex={-1}>
            <Inline text={questionOf(item, seed)} />
          </legend>
          <AnswerArea
            item={item}
            seed={seed}
            answer={answer}
            onChange={(a) => save(a, conf)}
            mode="exam"
            checked={false}
            verdict={null}
            uid={uid}
          />
        </fieldset>
        <div className="qcard-actions">
          <ConfidenceGroup uid={uid} value={conf} onChange={(c) => save(answer, c)} />
          <span className="qcard-submit">
            <span className="qcard-need">
              {isComplete(item, answer) ? (conf ? "已作答，交卷前都可以修改" : "再选信心") : "不给提示；交卷后统一给反馈"}
            </span>
          </span>
        </div>
      </form>
    </section>
  );
}

function Results({ set, run, runs }: { set: QuizSet; run: CheckpointRun; runs: CheckpointRun[] }) {
  const myths = misconceptionsOf(run);
  const pct = Math.round((run.points / run.max) * 100);
  const hid = `cp-${set.key}-h`;
  return (
    <div className="cp-results">
      <div className="card cp-score" role="status" aria-labelledby={hid}>
        <span className="row">
          <IconTile icon={ClipboardCheck} c="l1" />
          <h3 id={hid}>{`${set.name}结果 · 第 ${runs.length} 次`}</h3>
        </span>
        <span className="diag-score">
          <b>
            <NumberRoll value={pts(run.points)} />
          </b>
          <span>{`/ ${run.max} 分 · ${pct}% · ${new Date(run.at).toLocaleDateString("zh-CN")}`}</span>
        </span>
        <span className="meter" role="img" aria-label={`得分 ${pts(run.points)} / ${run.max}`}>
          <span style={{ "--v": pct } as React.CSSProperties} />
        </span>
        {set.key === EXAM_KEY && (
          <p className="cp-scaled">{`折算为评估页的 ${pts((run.points / run.max) * EXAM_WEIGHT)} / ${EXAM_WEIGHT} 分`}</p>
        )}
        {set.breakdown === "level" ? <LevelTable run={run} label={`${set.name}得分表：${set.key}`} /> : <LessonTable run={run} />}
        <div className="btn-row">
          <Button onClick={() => startCheckpoint(set.key)}>
            <RotateCcw aria-hidden="true" />
            {`再${set.key === EXAM_KEY ? "考" : "挑战"}一次（换一组数字）`}
          </Button>
        </div>
        {runs.length > 1 && (
          <p className="dim cp-history">{`历次：${runs.map((r, i) => `第 ${i + 1} 次 ${pts(r.points)} 分`).join(" · ")}`}</p>
        )}
      </div>
      {myths.length > 0 && (
        <div className="cp-myths" data-ts-repeat-group="checkpoint-misconceptions" data-ts-gap="sp-2">
          <h4 className="card-title">{`这次暴露的误区（${myths.length} 个）`}</h4>
          {myths.map((m) => (
            <MisconceptionCard key={m.id} id={m.id} />
          ))}
        </div>
      )}
      <ol className="cp-review" aria-label={`${set.name}逐题回顾`}>
        {run.results.map((r, i) => {
          const it = itemById(r.id);
          if (!it) return null;
          return (
            <li key={r.id}>
              <ReviewItem item={it} index={i} result={r} />
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function LevelTable({ run, label }: { run: CheckpointRun; label: string }) {
  const levels = byLevel(run);
  const count = (l: number) => run.results.filter((r) => itemById(r.id)?.level === l).length;
  return (
    <ScrollRegion className="tbl cp-levels" label={label}>
      <table>
        <caption className="sr-only">按难度级拆开的得分</caption>
        <thead>
          <tr>
            <th scope="col">难度</th>
            <th scope="col">题数</th>
            <th scope="col">得分</th>
          </tr>
        </thead>
        <tbody>
          {LEVELS.map((l) => (
            <tr key={l}>
              <th scope="row" className="mono">{`L${l} · ${LEVEL_NAME[l]}`}</th>
              <td className="num">{count(l)}</td>
              <td className="num">{`${pts(levels[l].points)} / ${levels[l].max}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

function LessonTable({ run }: { run: CheckpointRun }) {
  const lessons = byLesson(run);
  return (
    <ScrollRegion className="tbl cp-levels" label="期末测验得分表">
      <table>
        <caption className="sr-only">按课程拆开的得分</caption>
        <thead>
          <tr>
            <th scope="col">课程</th>
            <th scope="col">得分</th>
          </tr>
        </thead>
        <tbody>
          {LESSONS.filter((l) => lessons[l.id]).map((l) => (
            <tr key={l.id}>
              <th scope="row" className="mono">
                {l.optional ? "预备" : `Day ${l.day}`}
              </th>
              <td className="num">{`${pts(lessons[l.id]!.points)} / ${lessons[l.id]!.max}`}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </ScrollRegion>
  );
}

function ReviewItem({ item, index, result }: { item: Item; index: number; result: CheckpointRun["results"][number] }) {
  const uid = useId();
  const v = gradeItem(item, result.seed, result.answer);
  const tone = result.correct ? "ok" : result.credit > 0 ? "v" : "bad";
  return (
    <Collapsible className="cp-item">
      <CollapsibleTrigger className="cp-item-t">
        <span className="mono">{`Q${pad(index + 1)}`}</span>
        <span className="cp-item-topic">{item.topic}</span>
        <StatusChip tone={tone}>{`${pts(result.points)} / ${result.max} 分`}</StatusChip>
        <ChevronRight className="i cp-caret" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <section className="qcard" aria-labelledby={`${uid}-q`} data-state="checked">
          <CardHead item={item} />
          <div className="qcard-form">
            <fieldset disabled>
              <legend id={`${uid}-q`}>
                <Inline text={questionOf(item, result.seed)} />
              </legend>
              <AnswerArea
                item={item}
                seed={result.seed}
                answer={result.answer.kind === item.kind ? result.answer : emptyAnswer(item, result.seed)}
                onChange={() => {}}
                mode="exam"
                checked
                verdict={v.ok ? v : null}
                uid={uid}
              />
            </fieldset>
          </div>
          {v.ok ? (
            <FeedbackBody
              item={item}
              seed={result.seed}
              verdict={v}
              confidence={result.confidence}
              meta={`得 ${pts(result.points)} / ${result.max} 分`}
            />
          ) : (
            <p className="qmeta">这道题没有作答完整，记 0 分。</p>
          )}
        </section>
      </CollapsibleContent>
    </Collapsible>
  );
}
