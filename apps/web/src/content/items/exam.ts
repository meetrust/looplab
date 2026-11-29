import { itemById } from "./index";
import { LESSON_BANK } from "./lessons";
import type { Item } from "./types";

/** 期末测验在学习记录里的键（与各课关卡并列保存在 checkpoints 里） */
export const EXAM_KEY = "final";
/** 期末测验在评估页 100 分里占的分数；其余 70 分来自评分规则自评，按比例缩放 */
export const EXAM_WEIGHT = 30;
export const SELF_WEIGHT = 100 - EXAM_WEIGHT;

/**
 * 期末测验的 16 道题：每课 2 道，L4 迁移题 + 两道 L3 分析题中的一道（按测验种子轮换）。
 * 题目与关卡同源，但数字由这次测验的种子重新生成。
 */
export function examItems(runSeed: number): Item[] {
  return Object.values(LESSON_BANK).flatMap((items, i) => {
    const l3 = items.filter((it) => it.level === 3);
    const l4 = items.filter((it) => it.level === 4);
    const pick = l3[(runSeed + i) % l3.length];
    return [pick, l4[0]].filter((x): x is Item => Boolean(x));
  });
}

export interface AssessmentTotal {
  /** 评分规则自评（满分 100）缩放到 70 分 */
  self: number;
  /** 期末测验得分缩放到 30 分；没参加时为 null */
  exam: number | null;
  total: number;
}

const one = (n: number) => Math.round(n * 10) / 10;

/** 评估页总分 = 期末测验（自动判分，30 分）+ 评分规则自评（100 分缩放到 70 分），保留 1 位小数 */
export function assessmentTotal(selfOf100: number, exam: { points: number; max: number } | undefined): AssessmentTotal {
  const self = one((Math.max(0, Math.min(100, selfOf100)) * SELF_WEIGHT) / 100);
  const ex = exam && exam.max > 0 ? one((exam.points / exam.max) * EXAM_WEIGHT) : null;
  return { self, exam: ex, total: one(self + (ex ?? 0)) };
}

export const examLesson = (id: string) => itemById(id)?.lesson;
