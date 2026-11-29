import type { MisconceptionId } from "../misconceptions";

/**
 * 题库数据模型。题目只写数据，判分在 ./grade.ts，展示在 components/quiz。
 * 行内文本同课程内容，使用受控标记：`代码`、$公式$、**加粗**。
 */

/** L1 识记 · L2 应用 · L3 分析 · L4 迁移 */
export type Level = 1 | 2 | 3 | 4;
export type Confidence = "sure" | "unsure" | "guess";

export const LEVEL_NAME: Record<Level, string> = { 1: "识记", 2: "应用", 3: "分析", 4: "迁移" };
export const CONFIDENCE_NAME: Record<Confidence, string> = { sure: "有把握", unsure: "不确定", guess: "猜的" };

/** 错误答案的专属反馈：为什么不对，以及它属于哪个误区 */
export interface Wrong {
  why: string;
  tag: MisconceptionId;
}

export interface Option {
  text: string;
  /** 正确选项不填；每个错误选项都必须填 */
  wrong?: Wrong;
}

interface Base {
  id: string;
  /** 所属课程；答错时“回到课程”的去处 */
  lesson: string;
  level: Level;
  topic: string;
  /** 逐级提示；看 1 级本题最高 70%，看 2 级及以上最高 40% */
  hints: string[];
}

export interface ChoiceItem extends Base {
  kind: "choice";
  question: string;
  code?: string;
  options: Option[];
  correct: number;
  explain: string;
}

export interface NumericField {
  id: string;
  label: string;
  unit?: string;
  answer: number;
  /** 整数题必须完全相等；否则按相对误差 rel（默认 1e−3） */
  integer?: boolean;
  rel?: number;
}

/** 可换数字的题：variant(seed) 生成题面与标准答案；seed 为 0 时是课程里写明的那组数字 */
export interface NumericVariant {
  question: string;
  fields: NumericField[];
  /** 某一栏填了这个值时给出的专属反馈 */
  traps: ({ field: string; value: number } & Wrong)[];
  explain: string;
}

export interface NumericItem extends Base {
  kind: "numeric";
  variant: (seed: number) => NumericVariant;
}

export interface ShapeVariant {
  question: string;
  answer: number[];
  traps: ({ shape: number[] } & Wrong)[];
  explain: string;
}

export interface ShapeItem extends Base {
  kind: "shape";
  variant: (seed: number) => ShapeVariant;
}

/** 找错题：代码里恰有一行错；先点出那一行，再选改法 */
export interface BugItem extends Base {
  kind: "bug";
  question: string;
  lines: string[];
  bugLine: number;
  /** 点到没有错的行时的说明，按行号；错误行处留空字符串 */
  lineNotes: string[];
  fixes: Option[];
  correctFix: number;
  explain: string;
}

export type Item = ChoiceItem | NumericItem | ShapeItem | BugItem;
export type ItemKind = Item["kind"];

export const KIND_NAME: Record<ItemKind, string> = { choice: "单选", numeric: "数值", shape: "形状", bug: "找错" };
export const KIND_EYEBROW: Record<ItemKind, string> = { choice: "CHOOSE", numeric: "COMPUTE", shape: "SHAPE", bug: "FIND THE BUG" };

export const isParametric = (it: Item): it is NumericItem | ShapeItem => it.kind === "numeric" || it.kind === "shape";

export type Answer =
  | { kind: "choice"; choice: number }
  | { kind: "numeric"; values: string[] }
  | { kind: "shape"; value: string }
  | { kind: "bug"; line: number; fix: number };
