import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, ChevronLeft, ChevronRight, History, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { QuestionCard } from "@/components/quiz/question-card";
import { Atlas } from "@/components/shell/atlas";
import { NumberRoll } from "@/components/ts/number-roll";
import { Eyebrow, IconTile, SectionHead, StatusChip } from "@/components/ts/primitives";
import { Button } from "@/components/ui/button";
import { itemById } from "@/content/items";
import { dayLabel, dueQueue, reviewStats } from "@/content/items/review";
import { lessonById } from "@/content/lessons";
import { getProgress, useProgress } from "@/lib/progress";

const pad = (n: number) => String(n).padStart(2, "0");
const BOX_NAME = { 1: "1 天格", 2: "3 天格", 3: "7 天格" } as const;

/**
 * 三格间隔复习：今天到期的题依次作答，每题都是新变式（换数字、打乱选项）。
 * 答对且有把握进入更大的格子（1 → 3 → 7 天）；答对但没把握回到 3 天格；答错回到 1 天格。
 * 本次复习的题目清单在进入页面时定下来，答完的题不会从清单里消失，方便回看。
 */
export function ReviewPage() {
  const p = useProgress();
  const [queue, setQueue] = useState<string[] | null>(null);
  const [startedAt, setStartedAt] = useState(() => new Date(0).toISOString());
  const [cur, setCur] = useState(0);
  const [dir, setDir] = useState<"fwd" | "back" | null>(null);
  const legendRef = useRef<HTMLLegendElement>(null);

  useEffect(() => {
    setQueue(dueQueue(getProgress().review));
    setStartedAt(new Date().toISOString());
  }, []);
  useEffect(() => {
    if (dir) legendRef.current?.focus({ preventScroll: true });
  }, [cur, dir]);

  const stats = reviewStats(p.review);
  const done = (id: string) => p.items[id]?.attempts.filter((a) => a.at >= startedAt) ?? [];
  const answered = (queue ?? []).filter((id) => done(id).length > 0);
  const right = answered.filter((id) => done(id)[0]?.correct);
  const go = (n: number) => {
    if (!queue || n === cur || n < 0 || n >= queue.length) return;
    setDir(n > cur ? "fwd" : "back");
    setCur(n);
  };

  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>SPACED REVIEW</Eyebrow>
        <h1>今天要复习</h1>
        <p className="lede">
          答过的题按三格间隔复习：答错回到 1 天格，答对但没把握进 3 天格，答对且有把握一格一格升到 7
          天格。复习时每题都换一组数字或打乱选项，背答案没有用。
        </p>
      </section>

      <ul className="review-stats" aria-label="复习队列概况">
        <li className="stat">
          <b>{stats.due}</b>
          <span>今天到期</span>
        </li>
        <li className="stat">
          <b>{stats.flagged}</b>
          <span>其中有把握却答错</span>
        </li>
        <li className="stat">
          <b>{stats.total}</b>
          <span>{`队列共计 · 1 天格 ${stats.boxes[0]} · 3 天格 ${stats.boxes[1]} · 7 天格 ${stats.boxes[2]}`}</span>
        </li>
        <li className="stat">
          <b>{stats.next ? dayLabel(stats.next.day) : "—"}</b>
          <span>{stats.next ? `下一个复习日 · ${stats.next.count} 题` : "之后没有排期"}</span>
        </li>
      </ul>

      <section aria-labelledby="rv-h">
        <SectionHead idx="01" title="本次复习" meta="SESSION" id="rv-h" sub="清单在打开页面时确定；答完一题就会排好它的下一次复习时间。" />
        {queue === null ? null : queue.length === 0 ? (
          <div className="empty" role="status">
            <p>
              <b>{stats.total === 0 ? "还没有需要复习的题。" : "今天没有到期的题。"}</b>
              {stats.total === 0
                ? "在课程里作答题卡或完成一次关卡测验后，题目会按对错与信心排进复习队列。"
                : `下一次复习是${stats.next ? `${dayLabel(stats.next.day)}，共 ${stats.next.count} 题` : "以后"}。`}
            </p>
            <div className="btn-row">
              <Link className="act" to="/learn/$lessonId" params={{ lessonId: p.last?.lesson ?? "day1" }}>
                <ArrowRight aria-hidden="true" />
                回到课程
              </Link>
            </div>
          </div>
        ) : (
          <div className="diag">
            <div className="diag-main">
              <ol className="diag-rail" aria-label="复习题目">
                {queue.map((id, i) => {
                  const a = done(id)[0];
                  const s = !a ? "open" : a.correct ? "right" : "wrong";
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        className="diag-pip"
                        data-state={s}
                        aria-current={i === cur ? "step" : undefined}
                        aria-label={`第 ${i + 1} 题：${itemById(id)?.topic ?? id}，${s === "open" ? "未作答" : s === "right" ? "答对" : "答错"}`}
                        onClick={() => go(i)}
                      >
                        {s === "right" && <Check className="i" aria-hidden="true" />}
                        {s === "wrong" && <X className="i" aria-hidden="true" />}
                        {`R${pad(i + 1)}`}
                      </button>
                    </li>
                  );
                })}
              </ol>
              <div className="step-view">
                <div key={queue[cur]} className="step-pane" data-dir={dir ?? undefined}>
                  <ReviewCard id={queue[cur]!} index={cur} legendRef={legendRef} />
                </div>
              </div>
              <div className="btn-row between">
                <span className="dim mono step-count">{`${cur + 1} / ${queue.length}`}</span>
                <span className="btn-row">
                  <Button size="sm" variant="ghost" disabled={cur === 0} onClick={() => go(cur - 1)}>
                    <ChevronLeft aria-hidden="true" />
                    上一题
                  </Button>
                  <Button size="sm" disabled={cur === queue.length - 1} onClick={() => go(cur + 1)}>
                    下一题
                    <ChevronRight aria-hidden="true" />
                  </Button>
                </span>
              </div>
            </div>
            <div className="card diag-side" role="status" aria-labelledby="rv-result-h">
              <span className="row">
                <IconTile icon={History} c="l2" />
                <h3 id="rv-result-h">本次进度</h3>
              </span>
              <span className="diag-score">
                <b>
                  <NumberRoll value={String(answered.length)} />
                </b>
                <span>{`/ ${queue.length} 题已复习 · 答对 ${right.length} 题`}</span>
              </span>
              <span className="meter" role="img" aria-label={`已复习 ${answered.length} / ${queue.length} 题`}>
                <span style={{ "--v": (answered.length / queue.length) * 100 } as React.CSSProperties} />
              </span>
              <p>
                {answered.length === queue.length
                  ? "今天的复习完成了。答错的题明天还会出现，答对的题按格子推迟。"
                  : "每答完一题，它的下一次复习时间就会写在判定区里。"}
              </p>
            </div>
          </div>
        )}
      </section>
    </Atlas>
  );
}

function ReviewCard({ id, index, legendRef }: { id: string; index: number; legendRef: React.Ref<HTMLLegendElement> }) {
  const p = useProgress();
  const item = itemById(id)!;
  const lesson = lessonById(item.lesson);
  const entry = p.review[id];
  return (
    <div className="rv-card">
      <p className="rv-meta">
        <span className="mono">{lesson?.eyebrow.split(" · ")[0] ?? "预备诊断"}</span>
        {entry && <StatusChip tone={entry.flagged ? "bad" : "no"}>{entry.flagged ? "误区 · 优先" : BOX_NAME[entry.box]}</StatusChip>}
      </p>
      <QuestionCard
        id={id}
        fresh
        legendRef={legendRef}
        chip={
          <span className="k-chip" style={{ "--c": "var(--l2)" } as React.CSSProperties}>
            {`R${pad(index + 1)} · ${item.topic}`}
          </span>
        }
      />
    </div>
  );
}
