import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Minus, X } from "lucide-react";
import type { ReactNode, Ref } from "react";
import { Inline } from "@/components/ts/inline";
import { QUADRANT_NAME, type Quadrant, quadrant, type Verdict } from "@/content/items/grade";
import type { Confidence, Item, Wrong } from "@/content/items/types";
import { isParametric } from "@/content/items/types";
import { lessonById } from "@/content/lessons";
import { type MisconceptionId, misconception } from "@/content/misconceptions";
import { STAGES } from "@/content/types";

export const quadrantLine = (q: Quadrant, parametric: boolean) =>
  ({
    consolidate: "答对且有把握",
    lucky: parametric ? "答对但没把握，建议换一组数字再做" : "答对但没把握，建议重读解析，过几天再答",
    unlearned: "答错且没把握，先回到课程补这一节",
    misconception: "有把握却答错：这是一个误区，明天优先复习",
  })[q];

/** 一道题的解析文字（可换数字的题按这组数字生成） */
export function explainOf(item: Item, seed: number): string {
  if (isParametric(item)) return item.variant(seed).explain;
  return item.explain;
}

export function verdictTitle(v: Verdict) {
  return v.correct ? "回答正确" : v.credit > 0 ? "部分正确" : "回答不对";
}

/**
 * 判定区：判定行（图标 + 文字 + 对错 × 信心）、逐条说明、误区卡、解析，以及调用方给的得分行与按钮。
 * role="status"：核对后由读屏播报；headingRef 用于把焦点移到判定行。
 */
export function FeedbackBody({
  item,
  seed,
  verdict,
  confidence,
  headingRef,
  enter,
  meta,
  actions,
}: {
  item: Item;
  seed: number;
  verdict: Verdict;
  confidence: Confidence | null;
  headingRef?: Ref<HTMLParagraphElement>;
  enter?: boolean;
  meta?: ReactNode;
  actions?: ReactNode;
}) {
  const q = confidence ? quadrant(verdict.correct, confidence) : null;
  const tags = [...new Set(verdict.wrongs.map((w) => w.tag))];
  const tone = verdict.correct ? "ok" : verdict.credit > 0 ? "part" : "no";
  return (
    <div className={`qfeedback ${tone}`} data-quadrant={q ?? undefined} data-enter={enter || undefined} role="status">
      <p ref={headingRef} tabIndex={-1} className="qfeedback-h">
        {tone === "ok" ? (
          <Check className="i" aria-hidden="true" />
        ) : tone === "part" ? (
          <Minus className="i" aria-hidden="true" />
        ) : (
          <X className="i" aria-hidden="true" />
        )}
        {verdictTitle(verdict)}
        {q && (
          <span className="qquad">
            {`${QUADRANT_NAME[q]} · ${q === "misconception" && tags.length === 0 ? "有把握却没答对：明天优先复习" : quadrantLine(q, isParametric(item))}`}
          </span>
        )}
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
        <Inline text={explainOf(item, seed)} />
      </p>
      {meta && <p className="qmeta">{meta}</p>}
      {actions && <div className="btn-row">{actions}</div>}
    </div>
  );
}

export function MisconceptionCard({ id }: { id: MisconceptionId }) {
  const m = misconception(id);
  const lesson = lessonById(m.at.lesson);
  const stage = STAGES.find((s) => s.id === m.at.stage);
  return (
    <div className="myth-card" data-ts-surface="card">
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
