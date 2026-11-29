import { Check, Eye, Lightbulb, X } from "lucide-react";
import { useId, useState } from "react";
import { LabView } from "@/components/labs/registry";
import { CodeBlock } from "@/components/ts/code";
import { Inline, speakable } from "@/components/ts/inline";
import { MathBlock } from "@/components/ts/math";
import { Note, StatusChip } from "@/components/ts/primitives";
import { ScrollRegion } from "@/components/ts/scroll-region";
import { Button } from "@/components/ui/button";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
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
          <div>
            <Blocks blocks={b.left} lessonId={lessonId} />
          </div>
          <div>
            <Blocks blocks={b.right} lessonId={lessonId} />
          </div>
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
    case "predict":
      return <Predict block={b} lessonId={lessonId} />;
  }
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

/** 先预测再运行：选择后立即判定，并给出解释；记录到“能力掌握”。 */
function Predict({ block: b, lessonId }: { block: Extract<Block, { kind: "predict" }>; lessonId: string }) {
  const p = useProgress();
  const saved = lessonMastery(p, lessonId).predictions[b.id];
  const [value, setValue] = useState<number | null>(null);
  const chosen = value ?? saved ?? null;
  const legendId = useId();
  return (
    <div className="predict">
      <span className="k-chip" style={{ "--c": "var(--l3)" } as React.CSSProperties}>
        PREDICT
      </span>
      <fieldset>
        <legend id={legendId}>
          <Inline text={b.question} />
        </legend>
        <RadioGroup
          aria-labelledby={legendId}
          value={chosen === null ? "" : String(chosen)}
          onValueChange={(v) => {
            const n = Number(v);
            setValue(n);
            update((d) => {
              ensureMastery(d, lessonId).predictions[b.id] = n;
            });
          }}
        >
          {b.options.map((o, i) => (
            <label
              key={i}
              className="choice"
              data-result={
                chosen === null ? undefined : i === b.correct ? (chosen === i ? "right" : undefined) : chosen === i ? "wrong" : undefined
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
      {chosen !== null && (
        <div role="status" className="stack">
          <span className={`verdict ${chosen === b.correct ? "ok" : "no"}`}>
            {chosen === b.correct ? <Check className="i" aria-hidden="true" /> : <X className="i" aria-hidden="true" />}
            {chosen === b.correct ? "预测正确" : `预测不对，正确答案是第 ${b.correct + 1} 项`}
          </span>
          <p className="blk-p">
            <Inline text={b.explain} />
          </p>
        </div>
      )}
    </div>
  );
}
