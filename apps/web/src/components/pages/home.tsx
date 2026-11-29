import { REFERENCE_TOTAL } from "@looplab/core";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Check, Lightbulb, RotateCcw, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Atlas } from "@/components/shell/atlas";
import { CodeBlock } from "@/components/ts/code";
import { Inline, speakable } from "@/components/ts/inline";
import { colorVar, Eyebrow, Note, SectionHead, Stat, StatusChip } from "@/components/ts/primitives";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { DIAGNOSTIC } from "@/content/diagnostic";
import { LABS } from "@/content/labs";
import { LESSONS, lessonById, totalMinutes } from "@/content/lessons";
import { lessonMastery, type Progress, resetProgress, update, useProgress, wasReset } from "@/lib/progress";

const pad = (n: number) => String(n).padStart(2, "0");

function lessonStats(p: Progress, id: string) {
  const l = lessonById(id)!;
  const read = (p.reading[id] ?? []).length;
  const m = lessonMastery(p, id);
  const crit = l.criteria.filter((c) => m.criteria[c.id]).length;
  return { read, readPct: Math.round((read / l.sections.length) * 100), crit, critPct: Math.round((crit / l.criteria.length) * 100) };
}

export function HomePage() {
  const p = useProgress();
  const last = p.last ? lessonById(p.last.lesson) : undefined;
  const start = last ?? lessonById("day1") ?? LESSONS[0]!;
  const hours = totalMinutes() / 60;
  return (
    <Atlas>
      <section className="page-head" aria-labelledby="home-title">
        <Eyebrow>INTERACTIVE LLM ENGINEERING LAB</Eyebrow>
        <h1 id="home-title" className="hero-title">
          七天，从张量到 <span className="accent">Loop-MoE</span>
        </h1>
        <p className="lede">
          从一个空白代码文件出发，推导、实现并训练一个约 1M–10M 参数的 Decoder-only MoE + Loop Transformer。每一课都按“直觉 → 推导 → 形状 →
          代码 → 实验 → 独立实现 → 验收”推进，实验室里的数字全部在浏览器本地实时计算。
        </p>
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
              <small>{DIAGNOSTIC.length} 题 · 约 10 分钟</small>
            </span>
          </a>
        </div>
        <div className="stats">
          <Stat value={`${LESSONS.filter((l) => !l.optional).length} + 1`} label="天课程 + 可选预备模块" />
          <Stat value={`≈ ${hours.toFixed(0)} h`} label="有效学习时间（设计目标，不含训练机时）" />
          <Stat value={LABS.length} label="个实时计算的交互实验" />
          <Stat value={REFERENCE_TOTAL.toLocaleString("en-US")} label="参考模型参数（PyTorch 实际计数）" />
        </div>
      </section>

      <section aria-labelledby="path-h">
        <SectionHead
          idx="01"
          title="课程路径"
          sub="任意一课都可以直接进入；两条进度条分别是浏览进度与能力自评，互不替代。"
          meta="ROADMAP"
          id="path-h"
        />
        <ol className="path">
          {LESSONS.map((l) => {
            const s = lessonStats(p, l.id);
            return (
              <li key={l.id} style={{ display: "contents" }}>
                <Link
                  to="/learn/$lessonId"
                  params={{ lessonId: l.id }}
                  className="path-item"
                  style={colorVar(l.c)}
                  data-current={last?.id === l.id}
                >
                  <span className="day">
                    {l.optional ? "PREP · 可选" : `DAY ${l.day}`}
                    {last?.id === l.id ? " · 上次学到这里" : ""}
                  </span>
                  <h3>{l.title}</h3>
                  <p>
                    <Inline text={l.deliverable} />
                  </p>
                  <span className="meta">
                    <span>{(l.minutes / 60).toFixed(1)} h</span>
                    <span className="two-meters" style={{ flex: 1, minWidth: 140 }}>
                      <span>浏览</span>
                      <span className="meter" role="img" aria-label={`浏览 ${s.read} / ${l.sections.length} 节`}>
                        <span style={{ "--v": s.readPct } as React.CSSProperties} />
                      </span>
                      <span className="num">{s.readPct}%</span>
                      <span>掌握</span>
                      <span
                        className="meter"
                        role="img"
                        aria-label={`掌握自评 ${s.crit} / ${l.criteria.length} 项`}
                        style={{ "--c": "var(--good)" } as React.CSSProperties}
                      >
                        <span style={{ "--v": s.critPct } as React.CSSProperties} />
                      </span>
                      <span className="num">{s.critPct}%</span>
                    </span>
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
          idx="03"
          title="实验室"
          sub="八个实验共享同一个确定性数学引擎（@looplab/core），与 Python 参考实现用同一组 fixtures 交叉核验。"
          meta="LABS"
          id="labs-h"
        />
        <ul className="grid" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {LABS.map((lab) => (
            <li key={lab.id} style={{ display: "contents" }}>
              <Link to="/lab/$experimentId" params={{ experimentId: lab.id }} className="lab-card" style={colorVar(lab.c)}>
                <span className="no">{pad(lab.no)}</span>
                <h3>{lab.title}</h3>
                <p>{lab.goal}</p>
                <span className="meta">
                  <span className="tk" style={colorVar(lab.c)}>
                    {lab.eyebrow}
                  </span>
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

function Diagnostic() {
  const p = useProgress();
  const answers = p.diagnostic.answers;
  const hints = p.diagnostic.hints;
  const answered = DIAGNOSTIC.filter((q) => answers[q.id] !== undefined);
  const right = answered.filter((q) => answers[q.id] === q.correct);
  const review = [...new Set(answered.filter((q) => answers[q.id] !== q.correct).map((q) => q.review))];
  return (
    <section id="diagnostic" aria-labelledby="diag-h">
      <SectionHead
        idx="02"
        title="预备知识诊断"
        sub="不计分、可反复作答。答错的题会给出建议先读的课程；提示逐级展开。"
        meta="DIAGNOSTIC"
        id="diag-h"
      />
      <div className="stack lg">
        {DIAGNOSTIC.map((q, qi) => {
          const chosen = answers[q.id];
          const shown = hints[q.id] ?? 0;
          return (
            <div key={q.id} className="predict">
              <div className="row">
                <span className="k-chip" style={{ "--c": "var(--l1)" } as React.CSSProperties}>
                  Q{pad(qi + 1)} · {q.topic}
                </span>
              </div>
              <fieldset>
                <legend id={`dq-${q.id}`}>
                  <Inline text={q.question} />
                </legend>
                {q.code && <CodeBlock code={q.code} title="代码" />}
                <RadioGroup
                  aria-labelledby={`dq-${q.id}`}
                  value={chosen === undefined ? "" : String(chosen)}
                  onValueChange={(v) =>
                    update((d) => {
                      d.diagnostic.answers[q.id] = Number(v);
                    })
                  }
                >
                  {q.options.map((o, i) => (
                    <label
                      key={i}
                      className="choice"
                      data-result={
                        chosen === undefined ? undefined : i === q.correct && chosen === i ? "right" : chosen === i ? "wrong" : undefined
                      }
                    >
                      <RadioGroupItem value={String(i)} aria-label={speakable(o)} />
                      <span>
                        <Inline text={o} />
                      </span>
                    </label>
                  ))}
                </RadioGroup>
              </fieldset>
              {shown > 0 && (
                <ol className="hint-list" aria-label="提示">
                  {q.hints.slice(0, shown).map((h, i) => (
                    <li key={i}>
                      <span className="k">HINT {i + 1}</span>
                      <span>
                        <Inline text={h} />
                      </span>
                    </li>
                  ))}
                </ol>
              )}
              <div className="btn-row">
                <Button
                  size="sm"
                  disabled={shown >= q.hints.length}
                  onClick={() =>
                    update((d) => {
                      d.diagnostic.hints[q.id] = Math.min(q.hints.length, (d.diagnostic.hints[q.id] ?? 0) + 1);
                    })
                  }
                >
                  <Lightbulb aria-hidden="true" />
                  {shown >= q.hints.length ? "提示已全部展开" : `展开第 ${shown + 1} 级提示`}
                </Button>
              </div>
              {chosen !== undefined && (
                <div role="status" className="stack">
                  <span className={`verdict ${chosen === q.correct ? "ok" : "no"}`}>
                    {chosen === q.correct ? <Check className="i" aria-hidden="true" /> : <X className="i" aria-hidden="true" />}
                    {chosen === q.correct ? "回答正确" : "回答不对"}
                  </span>
                  <p className="blk-p">
                    <Inline text={q.explain} />
                  </p>
                </div>
              )}
            </div>
          );
        })}
        <div className="card" role="status">
          <h3>诊断结果</h3>
          <p>
            已作答 {answered.length} / {DIAGNOSTIC.length}，正确 {right.length}。
            {answered.length === DIAGNOSTIC.length && right.length === DIAGNOSTIC.length && " 预备知识齐全，可以直接从 Day 1 开始。"}
          </p>
          {review.length > 0 && (
            <div className="btn-row">
              {review.map((id) => {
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
        idx="04"
        title="学习记录"
        sub="只保存在这台设备的浏览器里（localStorage），不需要登录，也不会上传。"
        meta="PROGRESS"
        id="admin-h"
      />
      <div className="card">
        {reset && (
          <Note tone="warn" title="旧记录无法读取，已重新开始">
            原始数据已备份到 localStorage 的 looplab:progress:backup。
          </Note>
        )}
        <div className="row">
          <StatusChip tone="no">{`已读 ${reading} 节`}</StatusChip>
          <StatusChip tone="no">{`诊断作答 ${Object.keys(p.diagnostic.answers).length} 题`}</StatusChip>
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
              <AlertDialogDescription>浏览进度、能力自评、诊断答案和独立复现的自评分都会删除，且无法恢复。</AlertDialogDescription>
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
    </section>
  );
}
