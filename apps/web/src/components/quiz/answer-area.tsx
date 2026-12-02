import { ArrowDown, ArrowUp, Check, Lock, X } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Inline, speakable } from "@/components/ts/inline";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { sci, tuple } from "@/content/items/bank/util";
import { initialOrder, optionOrder, type Verdict } from "@/content/items/grade";
import type { Answer, Item, Option, Wrong } from "@/content/items/types";
import { readMotionTokens } from "@/lib/motion-tokens";
import { ExperimentView, type ExperimentState, initialState, reachedTarget, targetState } from "./experiments";

export type Mode = "practice" | "exam";

/** 一道题的空白答案 */
export function emptyAnswer(item: Item, seed: number): Answer {
  switch (item.kind) {
    case "choice":
      return { kind: "choice", choice: -1 };
    case "numeric":
      return { kind: "numeric", values: item.variant(seed).fields.map(() => "") };
    case "shape":
      return { kind: "shape", value: "" };
    case "bug":
      return { kind: "bug", line: -1, fix: -1 };
    case "order":
      return { kind: "order", order: initialOrder(item, seed) };
    case "estimate":
      return { kind: "estimate", value: "" };
    case "steps":
      return { kind: "steps", picks: item.steps.map(() => -1), tried: item.steps.map(() => []), done: 0 };
    case "pee":
      return { kind: "pee", predict: "", locked: false, reached: false, choice: -1 };
  }
}

export function Mark({ ok, text }: { ok: boolean; text: string }) {
  return (
    <span className={`qmark ${ok ? "ok" : "no"}`}>
      {ok ? <Check className="i" aria-hidden="true" /> : <X className="i" aria-hidden="true" />}
      {text}
    </span>
  );
}

export interface AreaProps {
  item: Item;
  seed: number;
  answer: Answer;
  onChange: (a: Answer) => void;
  mode: Mode;
  checked: boolean;
  verdict: Verdict | null;
  uid: string;
  /** 分步推导练习模式：当前这一步刚选错时的说明 */
  stepNote?: Wrong | null;
}

export function AnswerArea(p: AreaProps) {
  switch (p.item.kind) {
    case "choice":
      return <ChoiceArea {...p} item={p.item} />;
    case "numeric":
      return <NumericArea {...p} item={p.item} />;
    case "shape":
      return <ShapeArea {...p} item={p.item} />;
    case "bug":
      return <BugArea {...p} item={p.item} />;
    case "order":
      return <OrderArea {...p} item={p.item} />;
    case "estimate":
      return <EstimateArea {...p} item={p.item} />;
    case "steps":
      return <StepsArea {...p} item={p.item} />;
    case "pee":
      return <PeeArea {...p} item={p.item} />;
  }
}

type P<K extends Item["kind"]> = Omit<AreaProps, "item"> & { item: Extract<Item, { kind: K }> };

/** 选项列表（单选、找错的改法、分步推导的一步、预测–实验–解释的解释）。order：显示顺序，值是原始下标。 */
function Options({
  options,
  order,
  value,
  correct,
  onPick,
  checked,
  labelledBy,
  rightText,
  disabled,
}: {
  options: Option[];
  order?: number[];
  value: number;
  correct: number;
  onPick: (i: number) => void;
  checked: boolean;
  labelledBy: string;
  rightText: string;
  disabled?: boolean;
}) {
  const idx = order ?? options.map((_, i) => i);
  const short = options.every((o) => o.text.replace(/\$[^$]*\$/g, "xx").length <= 22);
  return (
    <RadioGroup
      className={short ? "choices-grid" : undefined}
      aria-labelledby={labelledBy}
      value={value < 0 ? "" : String(value)}
      onValueChange={(v) => onPick(Number(v))}
      disabled={disabled}
    >
      {idx.map((i) => {
        const o = options[i]!;
        return (
          <label
            key={i}
            className="choice"
            data-result={checked ? (i === correct ? "right" : i === value ? "wrong" : undefined) : undefined}
          >
            <RadioGroupItem value={String(i)} aria-label={speakable(o.text)} />
            <span className="choice-text">
              <Inline text={o.text} />
            </span>
            {checked && i === correct && <Mark ok text={rightText} />}
            {checked && i === value && i !== correct && <Mark ok={false} text="你的选择" />}
          </label>
        );
      })}
    </RadioGroup>
  );
}

function ChoiceArea({ item, seed, answer, onChange, checked, uid }: P<"choice">) {
  const chosen = answer.kind === "choice" ? answer.choice : -1;
  return (
    <Options
      options={item.options}
      order={optionOrder(item, seed)}
      value={chosen}
      correct={item.correct}
      onPick={(i) => onChange({ kind: "choice", choice: i })}
      checked={checked}
      labelledBy={`${uid}-q`}
      rightText="正确答案"
    />
  );
}

function NumericArea({ item, seed, answer, onChange, checked, verdict, uid }: P<"numeric">) {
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
              inputMode={f.signed ? "text" : "decimal"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={f.signed ? (f.integer ? "如 -12" : "如 -0.5") : f.integer ? "如 1,048,576" : "如 0.98"}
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
            <Mark
              ok={verdict.fields[i]!}
              text={
                verdict.fields[i]
                  ? "正确"
                  : `答案 ${f.integer ? f.answer.toLocaleString("en-US") : String(Number(f.answer.toPrecision(6)))}`
              }
            />
          )}
        </div>
      ))}
    </div>
  );
}

function ShapeArea({ item, seed, answer, onChange, checked, verdict, uid }: P<"shape">) {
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
        {checked && verdict && <Mark ok={verdict.correct} text={verdict.correct ? "正确" : `答案 ${tuple(v.answer)}`} />}
      </div>
    </div>
  );
}

function BugArea({ item, answer, onChange, checked, uid }: P<"bug">) {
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
            <BugCode code={code} />
          </label>
        ))}
      </RadioGroup>
      <p className="bug-step" id={`${uid}-fixes`}>
        第 2 步：选改法
      </p>
      <Options
        options={item.fixes}
        value={fix}
        correct={item.correctFix}
        onPick={(i) => onChange({ kind: "bug", line, fix: i })}
        checked={checked}
        labelledBy={`${uid}-fixes`}
        rightText="正确改法"
      />
    </div>
  );
}

/**
 * 排序题：每张卡片带“上移 / 下移”按钮。移动后焦点留在同一张卡片的同一个按钮上，
 * 并在读屏区播报新位置；卡片位置变化用 FLIP 过渡（减弱动效时直接到位）。
 */
function OrderArea({ item, answer, onChange, checked, verdict, uid }: P<"order">) {
  const order = answer.kind === "order" ? answer.order : [];
  const byId = new Map(item.cards.map((c) => [c.id, c]));
  const listRef = useRef<HTMLOListElement>(null);
  const before = useRef<Map<string, number> | null>(null);
  const [focus, setFocus] = useState<{ id: string; dir: "up" | "down" } | null>(null);
  const [say, setSay] = useState("");

  useLayoutEffect(() => {
    const prev = before.current;
    before.current = null;
    const list = listRef.current;
    if (!prev || !list) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const tokens = readMotionTokens();
    for (const el of list.querySelectorAll<HTMLElement>("[data-card]")) {
      const top = prev.get(el.dataset.card!);
      if (top === undefined || reduce) continue;
      const dy = top - el.getBoundingClientRect().top;
      if (!dy) continue;
      el.animate([{ transform: `translateY(${dy}px)` }, { transform: "none" }], {
        duration: tokens.duration * 1000,
        easing: `cubic-bezier(${tokens.ease.join(", ")})`,
      });
    }
  }, [order.join("|")]);

  useEffect(() => {
    if (!focus) return;
    const btn = listRef.current?.querySelector<HTMLButtonElement>(`[data-card="${focus.id}"] [data-move="${focus.dir}"]`);
    if (btn && !btn.disabled) btn.focus();
    else listRef.current?.querySelector<HTMLButtonElement>(`[data-card="${focus.id}"] button:not(:disabled)`)?.focus();
  }, [focus, order.join("|")]);

  const move = (i: number, d: -1 | 1) => {
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    const list = listRef.current;
    if (list) {
      before.current = new Map(
        [...list.querySelectorAll<HTMLElement>("[data-card]")].map((el) => [el.dataset.card!, el.getBoundingClientRect().top]),
      );
    }
    const next = [...order];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onChange({ kind: "order", order: next });
    setFocus({ id: order[i]!, dir: d < 0 ? "up" : "down" });
    setSay(`已移到第 ${j + 1} 位`);
  };

  const right = item.cards.map((c) => c.id);
  return (
    <div className="order">
      <p className="bug-step" id={`${uid}-order`}>
        用“上移 / 下移”把卡片排成正确顺序
      </p>
      <ol className="order-list" ref={listRef} aria-labelledby={`${uid}-order`} data-ts-gap="sp-2">
        {order.map((id, i) => {
          const card = byId.get(id)!;
          const ok = checked ? id === right[i] : undefined;
          return (
            <li
              key={id}
              data-card={id}
              className="order-card"
              data-ts-surface="card"
              data-result={checked ? (ok ? "right" : "wrong") : undefined}
            >
              <span className="order-n mono" aria-hidden="true">
                {i + 1}
              </span>
              <span className="order-t">
                <Inline text={card.text} />
              </span>
              {checked ? (
                <Mark ok={Boolean(ok)} text={ok ? "位置正确" : `应在第 ${right.indexOf(id) + 1} 位`} />
              ) : (
                <span className="order-moves" data-ts-role="control-list">
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    data-move="up"
                    aria-label={`上移：${speakable(card.text)}`}
                    disabled={i === 0}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp aria-hidden="true" />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    data-move="down"
                    aria-label={`下移：${speakable(card.text)}`}
                    disabled={i === order.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown aria-hidden="true" />
                  </Button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <span className="sr-only" role="status">
        {say}
      </span>
      {checked && verdict?.firstWrong !== undefined && verdict.firstWrong >= 0 && (
        <p className="sr-only">{`从第 ${verdict.firstWrong + 1} 个位置开始不对。`}</p>
      )}
    </div>
  );
}

function EstimateArea({ item, seed, answer, onChange, checked, verdict, uid }: P<"estimate">) {
  const v = item.variant(seed);
  const value = answer.kind === "estimate" ? answer.value : "";
  const full = verdict?.credit === 1;
  return (
    <div className="num-fields">
      <div className="num-field">
        <label htmlFor={`${uid}-est`}>估算值</label>
        <span className="num-input">
          <Input
            id={`${uid}-est`}
            inputMode="text"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            placeholder="如 2.1e9"
            value={value}
            readOnly={checked}
            onChange={(e) => onChange({ kind: "estimate", value: e.target.value })}
          />
          <span className="unit">{v.unit}</span>
        </span>
        {checked && verdict && (
          <Mark ok={full} text={`${full ? "量级正确" : verdict.credit > 0 ? "量级接近" : "量级不对"} · 答案约 ${sci(v.answer)}`} />
        )}
      </div>
    </div>
  );
}

/**
 * 分步推导。练习模式：一步一步来，选错当步给出说明并停留，全部通过后记录；
 * 关卡模式：全部步骤同时给出，各自选定后统一交卷。
 */
function StepsArea({ item, answer, onChange, mode, checked, uid, stepNote }: P<"steps">) {
  const a = answer.kind === "steps" ? answer : { kind: "steps" as const, picks: [], tried: [], done: 0 };
  const visible = checked || mode === "exam" ? item.steps.length : Math.min(a.done + 1, item.steps.length);
  return (
    <ol className="steps">
      {item.steps.slice(0, visible).map((st, i) => {
        const id = `${uid}-s${i}`;
        const locked = mode === "practice" && !checked && i < a.done;
        const firstTry = (a.tried[i]?.length ?? 0) === 0 && a.picks[i] === st.correct;
        return (
          <li
            key={i}
            className="step"
            data-state={locked ? "done" : i === a.done && mode === "practice" && !checked ? "current" : undefined}
          >
            <p className="step-h" id={id}>
              <span className="mono step-n">{`STEP ${i + 1}`}</span>
              <Inline text={st.prompt} />
              {checked && (
                <Mark
                  ok={firstTry}
                  text={firstTry ? "第一次就选对" : (a.tried[i]?.length ?? 0) > 0 ? `选错过 ${a.tried[i]!.length} 次` : "选错了"}
                />
              )}
            </p>
            {locked ? (
              <p className="step-done">
                <Check className="i" aria-hidden="true" />
                <Inline text={st.options[st.correct]!.text} />
              </p>
            ) : (
              <Options
                options={st.options}
                value={a.picks[i] ?? -1}
                correct={st.correct}
                onPick={(k) => {
                  const picks = [...a.picks];
                  picks[i] = k;
                  onChange({ ...a, picks });
                }}
                checked={checked}
                labelledBy={id}
                rightText="正确的一步"
              />
            )}
            {mode === "practice" && !checked && i === a.done && (
              <div className="step-note" aria-live="polite">
                {stepNote && (
                  <p>
                    <X className="i" aria-hidden="true" />
                    <span>
                      <b>这一步不对：</b>
                      <Inline text={stepNote.why} />
                    </span>
                  </p>
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function PeeArea({ item, seed, answer, onChange, checked, verdict, uid }: P<"pee">) {
  const v = item.variant(seed);
  const a = answer.kind === "pee" ? answer : { kind: "pee" as const, predict: "", locked: false, reached: false, choice: -1 };
  const [state, setState] = useState<ExperimentState>(() => initialState(v.experiment));
  useEffect(() => setState(initialState(v.experiment)), [seed, item.id]);
  const shownState: ExperimentState = checked ? targetState(v.experiment) : state;
  const predictOk = verdict?.parts?.[0];
  return (
    <div className="pee">
      <div className="pee-part">
        <p className="bug-step">
          <span className="mono step-n">1 · PREDICT</span>先预测，锁定后不能再改
        </p>
        <div className="num-field">
          <label htmlFor={`${uid}-pred`}>{v.predict.label}</label>
          <span className="num-input">
            <Input
              id={`${uid}-pred`}
              inputMode={v.predict.signed ? "text" : "decimal"}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              placeholder={v.predict.signed ? (v.predict.abs === 0 ? "如 -12" : "如 -0.5") : v.predict.abs === 0 ? "如 3" : "如 0.5"}
              value={a.predict}
              readOnly={checked || a.locked}
              onChange={(e) => onChange({ ...a, predict: e.target.value })}
            />
            {v.predict.unit && <span className="unit">{v.predict.unit}</span>}
          </span>
          {!checked && !a.locked && (
            <Button type="button" size="sm" disabled={a.predict.trim() === ""} onClick={() => onChange({ ...a, locked: true })}>
              <Lock aria-hidden="true" />
              锁定预测
            </Button>
          )}
          {checked && verdict && <Mark ok={Boolean(predictOk)} text={predictOk ? "预测正确" : `实际 ${v.predict.answer}`} />}
          {!checked && a.locked && <span className="qcard-need">已锁定</span>}
        </div>
      </div>
      <div className="pee-part" data-off={!a.locked && !checked ? true : undefined}>
        <p className="bug-step">
          <span className="mono step-n">2 · RUN</span>
          <span>
            <Inline text={v.task} />
          </span>
          {!checked && a.reached && <Mark ok text="已到达目标" />}
        </p>
        <ExperimentView
          experiment={v.experiment}
          state={shownState}
          disabled={checked || !a.locked}
          uid={uid}
          onChange={(s) => {
            setState(s);
            if (!a.reached && reachedTarget(v.experiment, s)) onChange({ ...a, reached: true });
          }}
        />
      </div>
      <div className="pee-part" data-off={!a.reached && !checked ? true : undefined}>
        <p className="bug-step" id={`${uid}-why`}>
          <span className="mono step-n">3 · EXPLAIN</span>
          {a.reached || checked ? "选出最好的解释" : "到达目标状态后才能选解释"}
        </p>
        <Options
          options={v.explanations}
          value={a.choice}
          correct={v.correct}
          onPick={(k) => onChange({ ...a, choice: k })}
          checked={checked}
          labelledBy={`${uid}-why`}
          rightText="最好的解释"
          disabled={!checked && !a.reached}
        />
      </div>
    </div>
  );
}

/**
 * 找错题的一行代码。行尾用空格对齐的注释拆成“对齐空格 + 注释”两段：桌面保留对齐；
 * 窄屏去掉对齐空格、注释另起一行（pre-wrap 下行尾的一串空格会悬挂到行框外）。
 */
function BugCode({ code }: { code: string }) {
  const m = code.match(/^(.*?\S)( {2,})(# .*)$/);
  if (!m) return <code>{code}</code>;
  return (
    <code>
      {m[1]}
      <span className="pad">{m[2]}</span>
      <span className="cmt">{m[3]}</span>
    </code>
  );
}
