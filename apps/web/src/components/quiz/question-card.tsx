import { hintFactor } from "@looplab/core";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Lightbulb, RefreshCw, RotateCcw, Shuffle, X } from "lucide-react";
import { type KeyboardEvent, type ReactNode, type Ref, useEffect, useId, useRef, useState } from "react";
import { CodeBlock } from "@/components/ts/code";
import { Inline, speakable } from "@/components/ts/inline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { itemById } from "@/content/items";
import { gradeItem, isComplete, nextReview, QUADRANT_NAME, quadrant, type Verdict } from "@/content/items/grade";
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
import { type MisconceptionId, misconception } from "@/content/misconceptions";
import { STAGES } from "@/content/types";
import { type Attempt, itemRecord, newVariant, recordAttempt, showHint, useProgress } from "@/lib/progress";

const CONFIDENCES: Confidence[] = ["sure", "unsure", "guess"];

/** 首次作答得分的说明：不看提示 100%，看 1 级 70%，看 2 级及以上 40% */
const capText = (hints: number) => `${Math.round(hintFactor(hints) * 100)}%`;

function emptyAnswer(item: Item, fields: number): Answer {
  switch (item.kind) {
    case "choice":
      return { kind: "choice", choice: -1 };
    case "numeric":
      return { kind: "numeric", values: Array.from({ length: fields }, () => "") };
    case "shape":
      return { kind: "shape", value: "" };
    case "bug":
      return { kind: "bug", line: -1, fix: -1 };
  }
}

/**
 * 一道题：作答 → 标注信心 → 核对 → 复盘。
 * 只有第一次作答计分；用过的提示降低这次的得分；核对后可以再答一次，可换数字的题换一组数字重做。
 * 题卡获得焦点时可用键盘：1–9 选选项、Enter 核对、H 展开提示、V 换一组数字。
 */
export function QuestionCard({ id, chip, legendRef }: { id: string; chip?: ReactNode; legendRef?: Ref<HTMLLegendElement> }) {
  // 课程引用的 id 都存在于题库（单元测试 items.test.ts 核对）
  const item = itemById(id)!;
  const p = useProgress();
  const rec = itemRecord(p, id);
  const last = rec.attempts.at(-1);
  const seed = rec.seed;
  const variant = isParametric(item) ? item.variant(seed) : null;
  const fieldCount = variant && "fields" in variant ? variant.fields.length : 0;

  const [retry, setRetry] = useState(false);
  const [draft, setDraft] = useState<Answer>(() => emptyAnswer(item, fieldCount));
  const [conf, setConf] = useState<Confidence | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justChecked, setJustChecked] = useState(false);
  const feedbackRef = useRef<HTMLParagraphElement>(null);
  const uid = useId();

  // 换了一组数字（种子变化）后回到作答状态
  const checked = Boolean(last && !retry && last.seed === seed);
  const shown: Answer = checked ? last!.answer : draft;
  const verdict: Verdict | null = checked ? gradeItem(item, last!.seed, last!.answer) : null;

  useEffect(() => {
    setDraft(emptyAnswer(item, fieldCount));
    setConf(null);
    setError(null);
  }, [seed, fieldCount, item]);

  useEffect(() => {
    if (checked && justChecked) feedbackRef.current?.focus();
  }, [checked, justChecked]);

  const complete = isComplete(item, draft) && conf !== null;
  const firstPending = rec.attempts.length === 0;

  const check = () => {
    if (checked || !complete || !conf) return;
    const v = gradeItem(item, seed, draft);
    if (!v.ok) {
      setError(v.error ?? "无法核对这个答案");
      return;
    }
    const tags = [...new Set(v.wrongs.map((w) => w.tag))] as MisconceptionId[];
    const q = quadrant(v.correct, conf);
    recordAttempt(
      id,
      { seed, answer: draft, correct: v.correct, confidence: conf, hints: rec.hints, tags },
      hintFactor(rec.hints),
      nextReview(p.review[id], q, tags),
    );
    setRetry(false);
    setError(null);
    setJustChecked(true);
  };

  const again = () => {
    setRetry(true);
    setJustChecked(false);
    setDraft(emptyAnswer(item, fieldCount));
    setConf(null);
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
    if (/^[1-9]$/.test(e.key) && !checked && item.kind === "choice") {
      const n = Number(e.key) - 1;
      if (item.options[n]) {
        e.preventDefault();
        setDraft({ kind: "choice", choice: n });
      }
    } else if ((e.key === "h" || e.key === "H") && rec.hints < item.hints.length) {
      e.preventDefault();
      hint();
    } else if ((e.key === "v" || e.key === "V") && checked && isParametric(item)) {
      e.preventDefault();
      reroll();
    }
  };

  const question = item.kind === "choice" || item.kind === "bug" ? item.question : variant!.question;
  const legendId = `${uid}-q`;
  const lesson = lessonById(item.lesson);
  const eyebrow = `${lesson?.eyebrow.split(" · ")[0] ?? "LOOPLAB"} · ${KIND_EYEBROW[item.kind]}`;

  return (
    <section className="qcard" aria-labelledby={legendId} onKeyDown={onKeyDown} data-state={checked ? "checked" : "answering"}>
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
        {!checked && rec.attempts.length > 0 && <span className="qcard-attempt">{`第 ${rec.attempts.length + 1} 次作答 · 不计分`}</span>}
      </div>

      <form
        className="qcard-form"
        onSubmit={(e) => {
          e.preventDefault();
          check();
        }}
      >
        <fieldset disabled={checked}>
          <legend id={legendId} ref={legendRef} tabIndex={-1}>
            <Inline text={question} />
          </legend>
          {item.kind === "choice" && item.code && <CodeBlock code={item.code} title="代码" />}
          <AnswerArea
            item={item}
            seed={checked ? last!.seed : seed}
            answer={shown}
            onChange={setDraft}
            checked={checked}
            verdict={verdict}
            uid={uid}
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
            <div className="qcard-conf">
              <span id={`${uid}-conf`} className="qcard-conf-l">
                信心
              </span>
              <RadioGroup
                className="conf-group"
                aria-labelledby={`${uid}-conf`}
                value={conf ?? ""}
                onValueChange={(v) => setConf(v as Confidence)}
              >
                {CONFIDENCES.map((c) => (
                  <label key={c} className="conf-opt">
                    <RadioGroupItem value={c} />
                    {CONFIDENCE_NAME[c]}
                  </label>
                ))}
              </RadioGroup>
            </div>
            <Button type="button" size="sm" disabled={rec.hints >= item.hints.length} onClick={hint}>
              <Lightbulb aria-hidden="true" />
              {rec.hints >= item.hints.length
                ? "提示已全部展开"
                : firstPending
                  ? `看第 ${rec.hints + 1} 级提示（本题最高 ${capText(rec.hints + 1)}）`
                  : `看第 ${rec.hints + 1} 级提示`}
            </Button>
            <span className="qcard-submit">
              {!complete && <span className="qcard-need">{isComplete(item, draft) ? "再选信心" : "先作答，再选信心"}</span>}
              <Button type="submit" variant="primary" disabled={!complete}>
                <Check aria-hidden="true" />
                核对答案
              </Button>
            </span>
          </div>
        )}
      </form>

      {checked && verdict && (
        <Feedback
          attempt={last!}
          attemptNo={rec.attempts.length}
          verdict={verdict}
          explain={variant?.explain ?? (item.kind === "choice" || item.kind === "bug" ? item.explain : "")}
          due={p.review[id]?.due}
          headingRef={feedbackRef}
          enter={justChecked}
          onAgain={again}
          onReroll={isParametric(item) ? reroll : undefined}
        />
      )}
    </section>
  );
}

function AnswerArea({
  item,
  seed,
  answer,
  onChange,
  checked,
  verdict,
  uid,
}: {
  item: Item;
  seed: number;
  answer: Answer;
  onChange: (a: Answer) => void;
  checked: boolean;
  verdict: Verdict | null;
  uid: string;
}) {
  switch (item.kind) {
    case "choice": {
      const chosen = answer.kind === "choice" ? answer.choice : -1;
      const short = item.options.every((o) => o.text.replace(/\$[^$]*\$/g, "xx").length <= 22);
      return (
        <RadioGroup
          className={short ? "choices-grid" : undefined}
          aria-labelledby={`${uid}-q`}
          value={chosen < 0 ? "" : String(chosen)}
          onValueChange={(v) => onChange({ kind: "choice", choice: Number(v) })}
        >
          {item.options.map((o, i) => (
            <label
              key={i}
              className="choice"
              data-result={checked ? (i === item.correct ? "right" : i === chosen ? "wrong" : undefined) : undefined}
            >
              <RadioGroupItem value={String(i)} aria-label={speakable(o.text)} />
              <span>
                <Inline text={o.text} />
              </span>
              {checked && i === item.correct && <Mark ok text="正确答案" />}
              {checked && i === chosen && i !== item.correct && <Mark ok={false} text="你的选择" />}
            </label>
          ))}
        </RadioGroup>
      );
    }
    case "numeric": {
      const v = item.variant(seed);
      const values = answer.kind === "numeric" ? answer.values : [];
      return (
        <div className="num-fields">
          {v.fields.map((f, i) => (
            <div key={f.id} className="num-field">
              <label htmlFor={`${uid}-${f.id}`}>{f.label}</label>
              <span className="num-input">
                <Input
                  id={`${uid}-${f.id}`}
                  inputMode="decimal"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={f.integer ? "如 1,048,576" : "如 0.98"}
                  value={values[i] ?? ""}
                  readOnly={checked}
                  onChange={(e) => {
                    const next = [...values];
                    next[i] = e.target.value;
                    onChange({ kind: "numeric", values: next });
                  }}
                />
                {f.unit && <span className="unit">{f.unit}</span>}
              </span>
              {checked && verdict?.fields && (
                <Mark ok={verdict.fields[i]!} text={verdict.fields[i] ? "正确" : `答案 ${f.answer.toLocaleString("en-US")}`} />
              )}
            </div>
          ))}
        </div>
      );
    }
    case "shape": {
      const v = item.variant(seed);
      const value = answer.kind === "shape" ? answer.value : "";
      return (
        <div className="num-fields">
          <div className="num-field">
            <label htmlFor={`${uid}-shape`}>形状</label>
            <span className="num-input">
              <Input
                id={`${uid}-shape`}
                autoComplete="off"
                spellCheck={false}
                placeholder="如 (2, 3)"
                value={value}
                readOnly={checked}
                onChange={(e) => onChange({ kind: "shape", value: e.target.value })}
              />
            </span>
            {checked && verdict && <Mark ok={verdict.correct} text={verdict.correct ? "正确" : `答案 (${v.answer.join(", ")})`} />}
          </div>
        </div>
      );
    }
    case "bug": {
      const line = answer.kind === "bug" ? answer.line : -1;
      const fix = answer.kind === "bug" ? answer.fix : -1;
      return (
        <div className="bug">
          <p className="bug-step" id={`${uid}-lines`}>
            第 1 步：点出有错的一行
          </p>
          <RadioGroup
            className="bug-lines"
            aria-labelledby={`${uid}-lines`}
            value={line < 0 ? "" : String(line)}
            onValueChange={(v) => onChange({ kind: "bug", line: Number(v), fix })}
          >
            {item.lines.map((code, i) => (
              <label
                key={i}
                className="bug-line"
                data-result={checked ? (i === item.bugLine ? "right" : i === line ? "wrong" : undefined) : undefined}
              >
                <RadioGroupItem value={String(i)} aria-label={`第 ${i + 1} 行：${code}`} />
                <span className="ln" aria-hidden="true">
                  {i + 1}
                </span>
                <code>{code}</code>
              </label>
            ))}
          </RadioGroup>
          <p className="bug-step" id={`${uid}-fixes`}>
            第 2 步：选改法
          </p>
          <RadioGroup
            aria-labelledby={`${uid}-fixes`}
            value={fix < 0 ? "" : String(fix)}
            onValueChange={(v) => onChange({ kind: "bug", line, fix: Number(v) })}
          >
            {item.fixes.map((o, i) => (
              <label
                key={i}
                className="choice"
                data-result={checked ? (i === item.correctFix ? "right" : i === fix ? "wrong" : undefined) : undefined}
              >
                <RadioGroupItem value={String(i)} aria-label={speakable(o.text)} />
                <span>
                  <Inline text={o.text} />
                </span>
                {checked && i === item.correctFix && <Mark ok text="正确改法" />}
                {checked && i === fix && i !== item.correctFix && <Mark ok={false} text="你的选择" />}
              </label>
            ))}
          </RadioGroup>
        </div>
      );
    }
  }
}

function Mark({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`qmark ${ok ? "ok" : "no"}`}>
      {ok ? <Check className="i" aria-hidden="true" /> : <X className="i" aria-hidden="true" />}
      {text}
    </span>
  );
}

const quadrantLine = (q: keyof typeof QUADRANT_NAME, parametric: boolean) =>
  ({
    consolidate: "答对且有把握",
    lucky: parametric ? "答对但没把握，建议换一组数字再做" : "答对但没把握，建议重读解析，过几天再答",
    unlearned: "答错且没把握，先回到课程补这一节",
    misconception: "有把握却答错：这是一个误区，明天优先复习",
  })[q];

function dueText(due: string | undefined) {
  if (!due) return null;
  const days = Math.max(1, Math.round((Date.parse(due) - Date.now()) / 86_400_000));
  return days === 1 ? "明天" : `${days} 天后`;
}

function Feedback({
  attempt,
  attemptNo,
  verdict,
  explain,
  due,
  headingRef,
  enter,
  onAgain,
  onReroll,
}: {
  attempt: Attempt;
  attemptNo: number;
  verdict: Verdict;
  explain: string;
  due: string | undefined;
  headingRef: Ref<HTMLParagraphElement>;
  /** 刚核对时播放一次入场（rise）；刷新后看到的旧结果不播放 */
  enter: boolean;
  onAgain: () => void;
  onReroll?: () => void;
}) {
  const q = attempt.confidence ? quadrant(attempt.correct, attempt.confidence) : null;
  const tags = [...new Set(verdict.wrongs.map((w) => w.tag))];
  const when = dueText(due);
  return (
    <div
      className={`qfeedback ${attempt.correct ? "ok" : "no"}`}
      data-quadrant={q ?? undefined}
      data-enter={enter || undefined}
      role="status"
    >
      <p ref={headingRef} tabIndex={-1} className="qfeedback-h">
        {attempt.correct ? <Check className="i" aria-hidden="true" /> : <X className="i" aria-hidden="true" />}
        {attempt.correct ? "回答正确" : "回答不对"}
        {q && <span className="qquad">{`${QUADRANT_NAME[q]} · ${quadrantLine(q, Boolean(onReroll))}`}</span>}
      </p>
      {verdict.notes.map((n) => (
        <p key={n} className="blk-p">
          <Inline text={n} />
        </p>
      ))}
      {verdict.wrongs.map((w: Wrong) => (
        <p key={w.why} className="blk-p">
          <Inline text={w.why} />
        </p>
      ))}
      {tags.map((t) => (
        <MisconceptionCard key={t} id={t} />
      ))}
      <p className="blk-p qexplain">
        <Inline text={explain} />
      </p>
      <p className="qmeta">
        {attempt.migrated
          ? "旧版本记录的作答，不计分"
          : attempt.scored
            ? `本题得分 ${Math.round((attempt.score ?? 0) * 100)}%${attempt.correct && attempt.hints > 0 ? `（看了 ${attempt.hints} 级提示，最高 ${capText(attempt.hints)}）` : ""}`
            : `第 ${attemptNo} 次作答，不计分`}
        {when && ` · 下次复习：${when}`}
      </p>
      <div className="btn-row">
        {onReroll ? (
          <Button size="sm" onClick={onReroll}>
            <Shuffle aria-hidden="true" />
            换一组数字再做
          </Button>
        ) : (
          <Button size="sm" onClick={onAgain}>
            {attempt.correct ? <RefreshCw aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
            再答一次
          </Button>
        )}
      </div>
    </div>
  );
}

function MisconceptionCard({ id }: { id: MisconceptionId }) {
  const m = misconception(id);
  const lesson = lessonById(m.at.lesson);
  const stage = STAGES.find((s) => s.id === m.at.stage);
  return (
    <div className="myth-card">
      <span className="myth-k">误区</span>
      <p className="myth-name">
        <Inline text={m.name} />
      </p>
      <p>
        <b>为什么诱人：</b>
        <Inline text={m.why} />
      </p>
      <p>
        <b>反例：</b>
        <Inline text={m.counter} />
      </p>
      {lesson && (
        <Link className="act sm" to="/learn/$lessonId" params={{ lessonId: lesson.id }} hash={`s-${m.at.stage}`}>
          <ArrowRight aria-hidden="true" />
          {`回到 ${lesson.eyebrow.split(" · ")[0]} · ${stage?.title ?? ""}`}
        </Link>
      )}
    </div>
  );
}
