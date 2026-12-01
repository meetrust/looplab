import { hintFactor } from "@looplab/core";
import { Check, Lightbulb, RefreshCw, RotateCcw, Shuffle } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { CodeBlock } from "@/components/ts/code";
import { Inline } from "@/components/ts/inline";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { itemById } from "@/content/items";
import { gradeItem, isComplete, nextReview, optionOrder, quadrant } from "@/content/items/grade";
import {
  type Answer,
  CONFIDENCE_NAME,
  type Confidence,
  isParametric,
  type Item,
  KIND_EYEBROW,
  KIND_NAME,
  LEVEL_NAME,
  type Wrong,
} from "@/content/items/types";
import { lessonById } from "@/content/lessons";
import type { MisconceptionId } from "@/content/misconceptions";
import { itemRecord, newVariant, recordAttempt, showHint, useProgress } from "@/lib/progress";
import { AnswerArea, emptyAnswer } from "./answer-area";
import { FeedbackBody } from "./feedback";

const CONFIDENCES: Confidence[] = ["sure", "unsure", "guess"];

/** 首次作答得分的上限：不看提示 100%，看 1 级 70%，看 2 级及以上 40% */
export const capText = (hints: number) => `${Math.round(hintFactor(hints) * 100)}%`;

/** 题面：单选、找错、排序与分步推导写在题目里；可换数字的题由这组数字生成 */
export function questionOf(item: Item, seed: number): string {
  return isParametric(item) ? item.variant(seed).question : item.question;
}

/** 题头：眉题（或调用方给的胶囊）、四格难度点、题型，以及右侧的附注 */
export function CardHead({ item, chip, note }: { item: Item; chip?: ReactNode; note?: ReactNode }) {
  const lesson = lessonById(item.lesson);
  const eyebrow = `${lesson?.eyebrow.split(" · ")[0] ?? "LOOPLAB"} · ${KIND_EYEBROW[item.kind]}`;
  return (
    <div className="qcard-head">
      {chip ?? <span className="qcard-eyebrow">{eyebrow}</span>}
      <span className="qcard-level" role="img" aria-label={`难度 L${item.level}，${LEVEL_NAME[item.level]}`}>
        {[1, 2, 3, 4].map((n) => (
          <i key={n} data-on={n <= item.level || undefined} />
        ))}
      </span>
      <span className="qcard-level-t" aria-hidden="true">{`L${item.level} · ${LEVEL_NAME[item.level]}`}</span>
      <span className="tk" style={{ "--c": "var(--l1)" } as React.CSSProperties}>
        {KIND_NAME[item.kind]}
      </span>
      {note}
    </div>
  );
}

export function ConfidenceGroup({ uid, value, onChange }: { uid: string; value: Confidence | null; onChange: (c: Confidence) => void }) {
  return (
    <div className="qcard-conf">
      <span id={`${uid}-conf`} className="qcard-conf-l">
        信心
      </span>
      <RadioGroup
        className="conf-group"
        aria-labelledby={`${uid}-conf`}
        value={value ?? ""}
        onValueChange={(v) => onChange(v as Confidence)}
      >
        {CONFIDENCES.map((c) => (
          <label key={c} className="conf-opt">
            <RadioGroupItem value={c} />
            {CONFIDENCE_NAME[c]}
          </label>
        ))}
      </RadioGroup>
    </div>
  );
}

/** 作答是否已经填好（分步推导看当前这一步；预测–实验–解释要三步都完成） */
function answered(item: Item, a: Answer) {
  if (item.kind === "steps" && a.kind === "steps") return (a.picks[a.done] ?? -1) >= 0;
  return isComplete(item, a);
}

function needText(item: Item, a: Answer) {
  if (answered(item, a)) return "再选信心";
  if (item.kind === "pee") return "依次完成预测、实验与解释";
  if (item.kind === "steps") return "先选这一步";
  return "先作答，再选信心";
}

/**
 * 数字键选项：单选按显示顺序；分步推导选当前这一步的候选。返回 null 表示这道题不接受数字键。
 */
export function pickByDigit(item: Item, seed: number, a: Answer, n: number): Answer | null {
  if (item.kind === "choice") {
    const i = optionOrder(item, seed)[n];
    return i === undefined ? null : { kind: "choice", choice: i };
  }
  if (item.kind === "steps" && a.kind === "steps") {
    const st = item.steps[a.done];
    if (!st || !st.options[n]) return null;
    const picks = [...a.picks];
    picks[a.done] = n;
    return { ...a, picks };
  }
  return null;
}

/**
 * 课内练习的一道题：作答 → 标注信心 → 核对 → 复盘。
 * 只有第一次作答计分；用过的提示降低这次的得分；核对后可以再答一次，可换数字的题换一组数字重做。
 * 分步推导一步一步核对：选错当步给出说明并停留，全部通过后记录，按第一次就选对的步数计分。
 * 题卡获得焦点时可用键盘：1–9 选选项、Enter 核对、H 展开提示、V 换一组数字。
 */
export function QuestionCard({
  id,
  chip,
  legendRef,
  fresh = false,
}: {
  id: string;
  chip?: ReactNode;
  legendRef?: Ref<HTMLLegendElement>;
  /** 复习模式：一打开就是新的一次作答；能换数字或打乱顺序的题先换一组 */
  fresh?: boolean;
}) {
  // 课程引用的 id 都存在于题库（单元测试 items.test.ts 核对）
  const item = itemById(id)!;
  const p = useProgress();
  const rec = itemRecord(p, id);
  const last = rec.attempts.at(-1);
  const seed = rec.seed;

  const [retry, setRetry] = useState(fresh);
  const [draft, setDraft] = useState<Answer>(() => emptyAnswer(item, seed));
  const [conf, setConf] = useState<Confidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stepNote, setStepNote] = useState<Wrong | null>(null);
  const [justChecked, setJustChecked] = useState(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const uid = useId();

  // 换了一组数字（种子变化）后回到作答状态
  const checked = Boolean(last && !retry && last.seed === seed);
  const shown: Answer = checked ? last!.answer : draft;
  const verdict = checked ? gradeItem(item, last!.seed, last!.answer) : null;

  useEffect(() => {
    setDraft(emptyAnswer(item, seed));
    setConf(null);
    setError(null);
    setStepNote(null);
  }, [seed, item]);

  useEffect(() => {
    if (checked && justChecked) feedbackRef.current?.focus();
  }, [checked, justChecked]);

  // 复习时发新变式：可换数字的题换一组数字，单选打乱选项，排序重新打乱
  useEffect(() => {
    if (fresh && (isParametric(item) || item.kind === "choice" || item.kind === "order")) newVariant(id);
  }, [fresh, id, item]);

  const ready = answered(item, draft) && conf !== null;
  const firstPending = rec.attempts.length === 0;

  const record = (answer: Answer) => {
    if (!conf) return;
    const v = gradeItem(item, seed, answer);
    if (!v.ok) {
      setError(v.error ?? "无法核对这个答案");
      return;
    }
    const tags = [...new Set(v.wrongs.map((w) => w.tag))] as MisconceptionId[];
    recordAttempt(
      id,
      { seed, answer, correct: v.correct, credit: v.credit, confidence: conf, hints: rec.hints, tags },
      v.credit * hintFactor(rec.hints),
      nextReview(p.review[id], quadrant(v.correct, conf), tags),
    );
    setRetry(false);
    setError(null);
    setStepNote(null);
    setJustChecked(true);
  };

  const checkStep = () => {
    if (item.kind !== "steps" || draft.kind !== "steps") return;
    const i = draft.done;
    const pick = draft.picks[i] ?? -1;
    const st = item.steps[i];
    if (!st || pick < 0) return;
    if (pick === st.correct) {
      const next = { ...draft, done: i + 1 };
      setStepNote(null);
      if (next.done === item.steps.length) record(next);
      else setDraft(next);
      return;
    }
    const tried = draft.tried.map((t, k) => (k === i ? [...t, pick] : t));
    const picks = [...draft.picks];
    picks[i] = -1;
    setDraft({ ...draft, tried, picks });
    setStepNote(st.options[pick]?.wrong ?? null);
  };

  const check = () => {
    if (checked || !ready) return;
    if (item.kind === "steps") checkStep();
    else record(draft);
  };

  const again = () => {
    setRetry(true);
    setJustChecked(false);
    setDraft(emptyAnswer(item, seed));
    setConf(null);
    setStepNote(null);
  };
  const reroll = () => {
    setRetry(false);
    setJustChecked(false);
    newVariant(id);
  };
  const hint = () => {
    if (rec.hints < item.hints.length) showHint(id, item.hints.length);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const t = e.target as HTMLElement;
    const typing = t.tagName === "INPUT" || t.tagName === "TEXTAREA";
    const control = t.tagName === "A" || (t.tagName === "BUTTON" && t.getAttribute("role") !== "radio");
    if (e.key === "Enter" && !typing && !control && !checked) {
      e.preventDefault();
      check();
      return;
    }
    if (typing) return;
    if (/^[1-9]$/.test(e.key) && !checked) {
      const next = pickByDigit(item, seed, draft, Number(e.key) - 1);
      if (next) {
        e.preventDefault();
        setDraft(next);
      }
    } else if ((e.key === "h" || e.key === "H") && rec.hints < item.hints.length) {
      e.preventDefault();
      hint();
    } else if ((e.key === "v" || e.key === "V") && checked && isParametric(item)) {
      e.preventDefault();
      reroll();
    }
  };

  const legendId = `${uid}-q`;
  const isSteps = item.kind === "steps" && draft.kind === "steps";

  return (
    <section className="qcard" aria-labelledby={legendId} onKeyDown={onKeyDown} data-state={checked ? "checked" : "answering"}>
      <CardHead
        item={item}
        chip={chip}
        note={
          !checked && rec.attempts.length > 0 && <span className="qcard-attempt">{`第 ${rec.attempts.length + 1} 次作答 · 不计分`}</span>
        }
      />

      <form
        className="qcard-form"
        onSubmit={(e) => {
          e.preventDefault();
          check();
        }}
      >
        <fieldset disabled={checked}>
          <legend id={legendId} ref={legendRef} tabIndex={-1}>
            <Inline text={questionOf(item, checked ? last!.seed : seed)} />
          </legend>
          {item.kind === "choice" && item.code && <CodeBlock code={item.code} title="代码" />}
          <AnswerArea
            item={item}
            seed={checked ? last!.seed : seed}
            answer={shown}
            onChange={setDraft}
            mode="practice"
            checked={checked}
            verdict={verdict}
            uid={uid}
            stepNote={stepNote}
          />
        </fieldset>

        {error && (
          <p className="qcard-error" role="alert">
            {error}
          </p>
        )}

        {rec.hints > 0 && (
          <ol className="hint-list" aria-label="提示">
            {item.hints.slice(0, rec.hints).map((h, i) => (
              <li key={i}>
                <span className="k">HINT {i + 1}</span>
                <span>
                  <Inline text={h} />
                </span>
              </li>
            ))}
          </ol>
        )}

        {!checked && (
          <div className="qcard-actions">
            <ConfidenceGroup uid={uid} value={conf} onChange={setConf} />
            <Button
              type="button"
              size="sm"
              disabled={rec.hints >= item.hints.length}
              data-surface-expand={`question-hint-${rec.hints + 1}`}
              onClick={hint}
            >
              <Lightbulb aria-hidden="true" />
              {rec.hints >= item.hints.length
                ? "提示已全部展开"
                : firstPending
                  ? `看第 ${rec.hints + 1} 级提示（本题最高 ${capText(rec.hints + 1)}）`
                  : `看第 ${rec.hints + 1} 级提示`}
            </Button>
            <span className="qcard-submit">
              {!ready && <span className="qcard-need">{needText(item, draft)}</span>}
              <Button type="submit" variant="primary" disabled={!ready}>
                <Check aria-hidden="true" />
                {isSteps ? `核对第 ${(draft as Extract<Answer, { kind: "steps" }>).done + 1} 步` : "核对答案"}
              </Button>
            </span>
          </div>
        )}
      </form>

      {checked && verdict && (
        <FeedbackBody
          item={item}
          seed={last!.seed}
          verdict={verdict}
          confidence={last!.confidence}
          headingRef={feedbackRef}
          enter={justChecked}
          meta={
            <>
              {last!.migrated
                ? "旧版本记录的作答，不计分"
                : last!.scored
                  ? `本题得分 ${Math.round((last!.score ?? 0) * 100)}%${last!.hints > 0 && (last!.credit ?? (last!.correct ? 1 : 0)) > 0 ? `（看了 ${last!.hints} 级提示，最高 ${capText(last!.hints)}）` : ""}`
                  : `第 ${rec.attempts.length} 次作答，不计分`}
              {dueText(p.review[id]?.due) && ` · 下次复习：${dueText(p.review[id]?.due)}`}
            </>
          }
          actions={
            isParametric(item) ? (
              <Button size="sm" onClick={reroll}>
                <Shuffle aria-hidden="true" />
                换一组数字再做
              </Button>
            ) : (
              <Button size="sm" onClick={again}>
                {last!.correct ? <RefreshCw aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
                再答一次
              </Button>
            )
          }
        />
      )}
    </section>
  );
}

export function dueText(due: string | undefined) {
  if (!due) return null;
  const days = Math.max(1, Math.round((Date.parse(due) - Date.now()) / 86_400_000));
  return days === 1 ? "明天" : `${days} 天后`;
}
