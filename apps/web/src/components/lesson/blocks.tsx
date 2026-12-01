import { Check, Eye, Lightbulb } from "lucide-react";
import { useId, useState } from "react";
import { LabView } from "@/components/labs/registry";
import { QuestionCard } from "@/components/quiz/question-card";
import { CodeBlock } from "@/components/ts/code";
import { Inline } from "@/components/ts/inline";
import { MathBlock } from "@/components/ts/math";
import { Note, StatusChip } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { pySource } from "@/content/pysrc";
import type { Block, CodeSource } from "@/content/types";
import { ensureMastery, lessonMastery, update, useProgress } from "@/lib/progress";

function codeOf(src: CodeSource): { code: string; path?: string } {
  if ("text" in src) return { code: src.text };
  return { code: pySource(src.py, src.region), path: src.region ? `${src.py} · ${src.region}` : src.py };
}

export function Blocks({ blocks, lessonId }: { blocks: Block[]; lessonId: string }) {
  return (
    <>
      {blocks.map((b, i) => (
        <BlockView key={i} block={b} lessonId={lessonId} />
      ))}
    </>
  );
}

function BlockView({ block: b, lessonId }: { block: Block; lessonId: string }) {
  switch (b.kind) {
    case "p":
      return (
        <p className="blk-p">
          <Inline text={b.text} />
        </p>
      );
    case "list": {
      const L = b.ordered ? "ol" : "ul";
      return (
        <L className="blk-list">
          {b.items.map((t, i) => (
            <li key={i}>
              <Inline text={t} />
            </li>
          ))}
        </L>
      );
    }
    case "math":
      return <MathBlock tex={b.tex} label={b.label} />;
    case "code": {
      const { code, path } = codeOf(b.source);
      return <CodeBlock code={code} lang={b.lang ?? "python"} title={b.title} path={path} />;
    }
    case "pair":
      return (
        <div className="pair">
          <PairColumn blocks={b.left} lessonId={lessonId} />
          <PairColumn blocks={b.right} lessonId={lessonId} />
        </div>
      );
    case "shapes":
      return (
        <ScrollRegion className="tbl shape-tbl" label={`形状表：${b.caption ?? "张量形状"}`}>
          <table>
            {b.caption && <caption>{b.caption}</caption>}
            <thead>
              <tr>
                <th scope="col">张量</th>
                <th scope="col">形状</th>
                <th scope="col">说明</th>
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r) => (
                <tr key={r.name}>
                  <td>
                    <code>{r.name}</code>
                  </td>
                  <td className="shape">{r.shape}</td>
                  <td>
                    <Inline text={r.note} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      );
    case "table":
      return (
        <ScrollRegion className="tbl" label={`表格：${b.caption ?? b.head.join("、")}`}>
          <table>
            {b.caption && <caption>{b.caption}</caption>}
            <thead>
              <tr>
                {b.head.map((h) => (
                  <th key={h} scope="col">
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {b.rows.map((r, i) => (
                <tr key={i}>
                  {r.map((c, j) => (
                    <td key={j}>
                      <Inline text={c} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ScrollRegion>
      );
    case "note":
      return (
        <Note tone={b.tone ?? "info"} title={b.title}>
          <Inline text={b.text} />
        </Note>
      );
    case "lab":
      return (
        <div className="stack">
          {b.note && (
            <p className="blk-p">
              <Inline text={b.note} />
            </p>
          )}
          <LabView id={b.id} embedded />
        </div>
      );
    case "drill":
      return <Drill block={b} lessonId={lessonId} />;
    case "item":
      return <QuestionCard id={b.id} />;
  }
}

function PairColumn({ blocks, lessonId }: { blocks: Block[]; lessonId: string }) {
  const isCodeGroup = blocks.length > 1 && blocks.every(({ kind }) => kind === "code");
  return (
    <div data-ts-repeat-group={isCodeGroup ? "reference-code" : undefined} data-ts-gap={isCodeGroup ? "sp-4" : undefined}>
      <Blocks blocks={blocks} lessonId={lessonId} />
    </div>
  );
}

const DRILL_LABEL = { derive: "手写推导", implement: "独立实现", explain: "概念解释" } as const;

/** 推导 / 实现任务：提示逐级展开，答案默认折叠；记录用了几级提示、是否看了答案。 */
function Drill({ block: b, lessonId }: { block: Extract<Block, { kind: "drill" }>; lessonId: string }) {
  const p = useProgress();
  const st = lessonMastery(p, lessonId).drills[b.id];
  const [shown, setShown] = useState(0);
  const [open, setOpen] = useState(false);
  const answerId = useId();
  const titleId = useId();
  const mark = (s: "hinted" | "revealed" | "solved") =>
    update((d) => {
      const m = ensureMastery(d, lessonId);
      if (m.drills[b.id] === "solved" && s !== "solved") return;
      m.drills[b.id] = s;
    });
  return (
    <section className="drill" aria-labelledby={titleId} aria-roledescription={DRILL_LABEL[b.type]}>
      <div className="drill-head">
        <span
          className="k-chip"
          style={{ "--c": b.type === "implement" ? "var(--l6)" : b.type === "derive" ? "var(--l2)" : "var(--l1)" } as React.CSSProperties}
        >
          {b.type === "implement" ? "IMPLEMENT" : b.type === "derive" ? "DERIVE" : "EXPLAIN"}
        </span>
        <h3 id={titleId}>
          <Inline text={b.title} />
        </h3>
        <span className="drill-state">
          {st === "solved" ? (
            <StatusChip tone="ok">独立完成</StatusChip>
          ) : st === "revealed" ? (
            <StatusChip tone="no">已看答案</StatusChip>
          ) : st === "hinted" ? (
            <StatusChip tone="v">用了提示</StatusChip>
          ) : null}
        </span>
      </div>
      <p className="drill-prompt">
        <Inline text={b.prompt} />
      </p>
      {shown > 0 && (
        <ol className="hint-list" aria-label="提示">
          {b.hints.slice(0, shown).map((h, i) => (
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
          disabled={shown >= b.hints.length}
          data-surface-expand={`lesson-hint-${shown + 1}`}
          onClick={() => {
            setShown((n) => n + 1);
            mark("hinted");
          }}
        >
          <Lightbulb aria-hidden="true" />
          {shown >= b.hints.length ? "提示已全部展开" : `展开第 ${shown + 1} 级提示（共 ${b.hints.length} 级）`}
        </Button>
        <Button
          size="sm"
          aria-expanded={open}
          aria-controls={answerId}
          data-surface-expand={open ? undefined : "lesson-answer"}
          onClick={() => {
            setOpen((o) => !o);
            if (!open) mark("revealed");
          }}
        >
          <Eye aria-hidden="true" />
          {open ? "收起答案" : "查看答案"}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => mark("solved")} disabled={st === "solved"}>
          <Check aria-hidden="true" />
          标记为独立完成
        </Button>
      </div>
      <div id={answerId} hidden={!open}>
        {open && (
          <div className="answer">
            <span className="answer-tag">ANSWER</span>
            <Blocks blocks={b.answer} lessonId={lessonId} />
          </div>
        )}
      </div>
    </section>
  );
}
