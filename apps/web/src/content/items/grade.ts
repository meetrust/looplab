import { gradeNumeric, gradeShape, sameShape } from "@looplab/core";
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
}

const fail = (error: string): Verdict => ({ ok: false, error, correct: false, wrongs: [], notes: [] });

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
      return { ok: true, correct, wrongs: !correct && opt.wrong ? [opt.wrong] : [], notes: [] };
    }
    case "numeric": {
      const v = item.variant(seed);
      const values = (a as Extract<Answer, { kind: "numeric" }>).values;
      const fields: boolean[] = [];
      const wrongs: Wrong[] = [];
      const notes: string[] = [];
      for (const [i, f] of v.fields.entries()) {
        const r = gradeNumeric(values[i] ?? "", f.answer, { integer: f.integer, rel: f.rel });
        if (!r.ok) return fail(`${f.label}：${r.error}`);
        fields.push(r.correct);
        if (r.correct) continue;
        const trap = v.traps.find((t) => t.field === f.id && t.value === r.value);
        if (trap) wrongs.push({ tag: trap.tag, why: trap.why });
        else notes.push(`${f.label}不对。`);
      }
      return { ok: true, correct: fields.every(Boolean), wrongs, notes, fields };
    }
    case "shape": {
      const v = item.variant(seed);
      const raw = (a as Extract<Answer, { kind: "shape" }>).value;
      const r = gradeShape(raw, v.answer);
      if (!r.ok) return fail(r.error);
      if (r.correct) return { ok: true, correct: true, wrongs: [], notes: [] };
      const trap = v.traps.find((t) => sameShape(t.shape, r.value));
      if (trap) return { ok: true, correct: false, wrongs: [{ tag: trap.tag, why: trap.why }], notes: [] };
      const note =
        r.value.length !== v.answer.length
          ? `维数不对：你填了 ${r.value.length} 维，答案是 ${v.answer.length} 维。`
          : `从第 ${r.firstMismatch + 1} 维开始不对。`;
      return { ok: true, correct: false, wrongs: [], notes: [note] };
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
      return { ok: true, correct: lineOk && fixOk, wrongs, notes };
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
