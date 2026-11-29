import { gradeEstimate, gradeNumeric, gradeOrder, gradeShape, mulberry32, sameShape } from "@looplab/core";
import type { MisconceptionId } from "../misconceptions";
import type { Answer, Confidence, Item, Wrong } from "./types";

export interface Verdict {
  /** 输入无法解析时为 false：不判对错，只提示 error，也不记录作答 */
  ok: boolean;
  error?: string;
  correct: boolean;
  /** 命中的错误答案专属反馈（带误区标签） */
  wrongs: Wrong[];
  /** 没有误区标签的说明，例如“第 2 维不对”“第 1 行没有错” */
  notes: string[];
  /** 数值题每一栏是否正确 */
  fields?: boolean[];
  /** 得分比例 0–1：估算题差 2–10 倍得 0.5，分步推导按步，预测–实验–解释按两部分；其余题对 1 错 0 */
  credit: number;
  /** 排序题第一个放错的位置；分步推导与预测–实验–解释每一部分是否正确 */
  firstWrong?: number;
  parts?: boolean[];
}

const fail = (error: string): Verdict => ({ ok: false, error, correct: false, wrongs: [], notes: [], credit: 0 });
const judged = (correct: boolean, wrongs: Wrong[] = [], notes: string[] = []): Verdict => ({
  ok: true,
  correct,
  wrongs,
  notes,
  credit: correct ? 1 : 0,
});

/** 由题目 id 与种子得到一个稳定的随机数发生器（同一题、同一种子，顺序永远一样） */
function rngFor(id: string, seed: number) {
  let h = 2166136261;
  for (const ch of id) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return mulberry32((h ^ Math.imul(seed, 2654435761)) >>> 0);
}

function shuffled<T>(xs: readonly T[], rand: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}

/** 单选题的显示顺序：种子 0 是原顺序，其余种子打乱。作答记录里存的始终是原始下标。 */
export function optionOrder(item: Item, seed: number): number[] {
  if (item.kind !== "choice") return [];
  const ids = item.options.map((_, i) => i);
  return seed === 0 ? ids : shuffled(ids, rngFor(item.id, seed));
}

/** 排序题的初始顺序：按种子打乱，保证不是正确顺序 */
export function initialOrder(item: Item, seed: number): string[] {
  if (item.kind !== "order") return [];
  const ids = item.cards.map((c) => c.id);
  const rand = rngFor(item.id, seed);
  for (let i = 0; i < 20; i++) {
    const s = shuffled(ids, rand);
    if (s.some((v, k) => v !== ids[k])) return s;
  }
  return [...ids.slice(1), ids[0]!];
}

/** 答案是否填完整（决定“核对答案”能否按下） */
export function isComplete(item: Item, a: Answer | null): boolean {
  if (!a || a.kind !== item.kind) return false;
  switch (a.kind) {
    case "choice":
      return a.choice >= 0;
    case "numeric":
      return a.values.length > 0 && a.values.every((v) => v.trim() !== "");
    case "shape":
      return a.value.trim() !== "";
    case "bug":
      return a.line >= 0 && a.fix >= 0;
    case "order":
      return a.order.length > 0;
    case "estimate":
      return a.value.trim() !== "";
    case "steps":
      return a.picks.length === (item as Extract<Item, { kind: "steps" }>).steps.length && a.picks.every((v) => v >= 0);
    case "pee":
      return a.locked && a.reached && a.predict.trim() !== "" && a.choice >= 0;
  }
}

export function gradeItem(item: Item, seed: number, a: Answer): Verdict {
  if (a.kind !== item.kind) return fail("答案类型与题目不符");
  switch (item.kind) {
    case "choice": {
      const choice = (a as Extract<Answer, { kind: "choice" }>).choice;
      const opt = item.options[choice];
      if (!opt) return fail("请选择一个选项");
      const correct = choice === item.correct;
      return judged(correct, !correct && opt.wrong ? [opt.wrong] : []);
    }
    case "numeric": {
      const v = item.variant(seed);
      const values = (a as Extract<Answer, { kind: "numeric" }>).values;
      const fields: boolean[] = [];
      const wrongs: Wrong[] = [];
      const notes: string[] = [];
      for (const [i, f] of v.fields.entries()) {
        const r = gradeNumeric(values[i] ?? "", f.answer, { integer: f.integer, rel: f.rel, abs: f.abs });
        if (!r.ok) return fail(`${f.label}：${r.error}`);
        fields.push(r.correct);
        if (r.correct) continue;
        // 陷阱值按同一栏的容差匹配（整数栏必须完全相等）
        const near = (t: number) =>
          f.integer ? t === r.value : Math.abs(t - r.value) <= Math.max((f.rel ?? 1e-3) * Math.abs(t), f.abs ?? 0, 1e-12);
        const trap = v.traps.find((t) => t.field === f.id && near(t.value));
        if (trap) wrongs.push({ tag: trap.tag, why: trap.why });
        else notes.push(`${f.label}不对。`);
      }
      return { ...judged(fields.every(Boolean), wrongs, notes), fields };
    }
    case "shape": {
      const v = item.variant(seed);
      const raw = (a as Extract<Answer, { kind: "shape" }>).value;
      const r = gradeShape(raw, v.answer);
      if (!r.ok) return fail(r.error);
      if (r.correct) return judged(true);
      const trap = v.traps.find((t) => sameShape(t.shape, r.value));
      if (trap) return judged(false, [{ tag: trap.tag, why: trap.why }]);
      const note =
        r.value.length !== v.answer.length
          ? `维数不对：你填了 ${r.value.length} 维，答案是 ${v.answer.length} 维。`
          : `从第 ${r.firstMismatch + 1} 维开始不对。`;
      return judged(false, [], [note]);
    }
    case "bug": {
      const { line, fix } = a as Extract<Answer, { kind: "bug" }>;
      if (!item.lines[line] || !item.fixes[fix]) return fail("请先点出一行，再选改法");
      const lineOk = line === item.bugLine;
      const fixOk = fix === item.correctFix;
      const notes: string[] = [];
      const wrongs: Wrong[] = [];
      if (!lineOk) notes.push(item.lineNotes[line] || `第 ${line + 1} 行没有错。`);
      const w = item.fixes[fix]!.wrong;
      if (!fixOk && w) wrongs.push(w);
      if (lineOk && !fixOk) notes.unshift("行号对了，改法不对。");
      if (!lineOk && fixOk) notes.unshift(`改法对了，但它改的是第 ${item.bugLine + 1} 行。`);
      return judged(lineOk && fixOk, wrongs, notes);
    }
    case "order": {
      const order = (a as Extract<Answer, { kind: "order" }>).order;
      const ids = item.cards.map((c) => c.id);
      if (order.length !== ids.length || ids.some((id) => !order.includes(id))) return fail("卡片不完整，请重新排序");
      const r = gradeOrder(order, ids);
      if (r.correct) return judged(true);
      const pos = (id: string) => order.indexOf(id);
      const wrongs = item.traps.filter((t) => pos(t.first) < pos(t.second)).map(({ why, tag }) => ({ why, tag }));
      const at = item.cards.find((c) => c.id === order[r.firstWrong])!;
      return { ...judged(false, wrongs, [`从第 ${r.firstWrong + 1} 个位置开始不对：这里放的是“${at.text}”。`]), firstWrong: r.firstWrong };
    }
    case "estimate": {
      const v = item.variant(seed);
      const r = gradeEstimate((a as Extract<Answer, { kind: "estimate" }>).value, v.answer);
      if (!r.ok) return fail(r.error);
      const times = r.ratio < 10 ? r.ratio.toFixed(1) : Math.round(r.ratio).toLocaleString("en-US");
      const side = r.value > v.answer ? "偏大" : "偏小";
      const note =
        r.score === 1
          ? `与答案相差 ${times} 倍以内，量级正确。`
          : r.score === 0.5
            ? `${side}约 ${times} 倍：量级接近，得一半分。差 2 倍以内才算估准。`
            : `${side}约 ${times} 倍，超出 10 倍，量级不对。`;
      return { ok: true, correct: r.score === 1, wrongs: [], notes: [note], credit: r.score };
    }
    case "steps": {
      const { picks, tried } = a as Extract<Answer, { kind: "steps" }>;
      if (picks.length !== item.steps.length || picks.some((p, i) => !item.steps[i]!.options[p])) return fail("还有步骤没有选");
      const parts = item.steps.map((st, i) => picks[i] === st.correct && (tried[i]?.length ?? 0) === 0);
      const wrongs: Wrong[] = [];
      for (const [i, st] of item.steps.entries()) {
        const chosen = [...(tried[i] ?? []), ...(picks[i] === st.correct ? [] : [picks[i]!])];
        for (const c of chosen) {
          const w = st.options[c]?.wrong;
          if (w && !wrongs.some((x) => x.why === w.why)) wrongs.push(w);
        }
      }
      const good = parts.filter(Boolean).length;
      const notes = good === parts.length ? [] : [`${parts.length} 步中有 ${good} 步第一次就选对。`];
      return { ok: true, correct: good === parts.length, wrongs, notes, credit: good / parts.length, parts };
    }
    case "pee": {
      const v = item.variant(seed);
      const ans = a as Extract<Answer, { kind: "pee" }>;
      const r = gradeNumeric(ans.predict, v.predict.answer, { abs: v.predict.abs, rel: 0 });
      if (!r.ok) return fail(`${v.predict.label}：${r.error}`);
      const opt = v.explanations[ans.choice];
      if (!opt) return fail("请选择一个解释");
      const explainOk = ans.choice === v.correct;
      const wrongs: Wrong[] = [];
      const notes: string[] = [];
      if (!r.correct) {
        const trap = v.traps.find((t) => Math.abs(t.value - r.value) <= v.predict.abs);
        if (trap) wrongs.push({ why: trap.why, tag: trap.tag });
        else notes.push(`预测不对：实验里的实际值是 ${v.predict.answer}。`);
      }
      if (!explainOk && opt.wrong) wrongs.push(opt.wrong);
      const parts = [r.correct, explainOk];
      return { ok: true, correct: r.correct && explainOk, wrongs, notes, credit: parts.filter(Boolean).length / 2, parts };
    }
  }
}

/** 对错 × 信心的四种结果 */
export type Quadrant = "consolidate" | "lucky" | "unlearned" | "misconception";
export const QUADRANT_NAME: Record<Quadrant, string> = { consolidate: "巩固", lucky: "侥幸", unlearned: "未学会", misconception: "误区" };

export function quadrant(correct: boolean, c: Confidence): Quadrant {
  if (correct) return c === "sure" ? "consolidate" : "lucky";
  return c === "sure" ? "misconception" : "unlearned";
}

export interface ReviewEntry {
  /** 三格间隔复习：1 格 1 天、2 格 3 天、3 格 7 天 */
  box: 1 | 2 | 3;
  due: string;
  /** 高信心答错：按误区处理，首页优先提醒 */
  flagged: boolean;
  tags: MisconceptionId[];
}

const DAYS = { 1: 1, 2: 3, 3: 7 } as const;

export function nextReview(prev: ReviewEntry | undefined, q: Quadrant, tags: MisconceptionId[], now = new Date()): ReviewEntry {
  const box: 1 | 2 | 3 = q === "consolidate" ? (Math.min((prev?.box ?? 2) + 1, 3) as 1 | 2 | 3) : q === "lucky" ? 2 : 1;
  const due = new Date(now.getTime() + DAYS[box] * 86_400_000).toISOString();
  return { box, due, flagged: q === "misconception", tags };
}
