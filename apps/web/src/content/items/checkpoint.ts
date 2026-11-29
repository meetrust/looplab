import { mulberry32 } from "@looplab/core";
import type { CheckpointResult, CheckpointRun, Progress } from "@/lib/progress";
import type { MisconceptionId } from "../misconceptions";
import { gradeItem, nextReview, quadrant, type ReviewEntry } from "./grade";
import { itemById, itemsOfLesson } from "./index";
import type { Answer, Confidence, Item, Level } from "./types";

/** 关卡分值：L1 = 1、L2 = 2、L3 = 3、L4 = 4；每课 8 题（2、3、2、1）满分 18 */
export const POINTS: Record<Level, number> = { 1: 1, 2: 2, 3: 3, 4: 4 };
export const LEVELS: Level[] = [1, 2, 3, 4];

export const maxPoints = (items: Item[]) => items.reduce((a, it) => a + POINTS[it.level], 0);

/** 关卡每次抽题的配比：L1 ×2、L2 ×3、L3 ×2、L4 ×1，共 8 题、满分 18 */
export const LEVEL_COUNT: Record<Level, number> = { 1: 2, 2: 3, 3: 2, 4: 1 };

/**
 * 一次关卡的题目：按难度配比从本课题库里抽。某一级的题多于配比时，按关卡种子轮换抽取；
 * 输出保持题库里的顺序。同一课、同一种子，抽到的题永远一样（草稿与成绩都能复原）。
 */
export function checkpointItems(lesson: string, runSeed: number): Item[] {
  const bank = itemsOfLesson(lesson);
  let h = 2166136261;
  for (const ch of lesson) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  const rand = mulberry32((h ^ Math.imul(runSeed, 2654435761)) >>> 0);
  const keep = new Set<string>();
  for (const l of LEVELS) {
    const pool = bank.filter((it) => it.level === l).map((it) => it.id);
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rand() * (i + 1));
      [pool[i], pool[j]] = [pool[j]!, pool[i]!];
    }
    for (const id of pool.slice(0, LEVEL_COUNT[l])) keep.add(id);
  }
  return bank.filter((it) => keep.has(it.id));
}

/** 一次关卡里第 index 道题的种子：由这次关卡的种子派生，永不为 0（0 是课程正文里那组数字） */
export function itemSeed(runSeed: number, index: number): number {
  const s = (Math.imul(runSeed ^ 0x9e3779b9, 2654435761) + Math.imul(index + 1, 40503)) >>> 0;
  return s % 2147483647 || 1;
}

export interface DraftAnswer {
  answer: Answer;
  confidence: Confidence | null;
}

/**
 * 交卷评分：逐题判分，得分 = 分值 × 得分比例；没答或答不完整的题记 0 分。
 * 同时为每道题生成下一次复习的时间（对错 × 信心）。
 */
export function scoreCheckpoint(
  lesson: string,
  runSeed: number,
  answers: Record<string, DraftAnswer>,
  now = new Date(),
  prevReview: Record<string, ReviewEntry> = {},
): { run: CheckpointRun; review: Record<string, ReviewEntry> } {
  return scoreSet(checkpointItems(lesson, runSeed), runSeed, answers, now, prevReview);
}

/** 任意一组题的交卷评分（关卡与期末测验共用）：第 i 道题的种子是 itemSeed(runSeed, i) */
export function scoreSet(
  items: Item[],
  runSeed: number,
  answers: Record<string, DraftAnswer>,
  now = new Date(),
  prevReview: Record<string, ReviewEntry> = {},
): { run: CheckpointRun; review: Record<string, ReviewEntry> } {
  const review: Record<string, ReviewEntry> = {};
  const results: CheckpointResult[] = items.map((it, i) => {
    const seed = itemSeed(runSeed, i);
    const a = answers[it.id];
    const max = POINTS[it.level];
    const confidence: Confidence = a?.confidence ?? "guess";
    const v = a ? gradeItem(it, seed, a.answer) : null;
    const ok = Boolean(v?.ok);
    const credit = ok ? v!.credit : 0;
    const correct = ok && v!.correct;
    const tags = ok ? ([...new Set(v!.wrongs.map((w) => w.tag))] as MisconceptionId[]) : [];
    review[it.id] = nextReview(prevReview[it.id], quadrant(correct, confidence), tags, now);
    return {
      id: it.id,
      seed,
      answer: a?.answer ?? { kind: "choice", choice: -1 },
      confidence,
      correct,
      credit,
      points: Math.round(max * credit * 100) / 100,
      max,
      tags,
    };
  });
  const points = Math.round(results.reduce((s, r) => s + r.points, 0) * 100) / 100;
  return { run: { at: now.toISOString(), seed: runSeed, results, points, max: maxPoints(items) }, review };
}

export interface LevelScore {
  points: number;
  max: number;
}

/** 按难度级拆开一次测验的得分 */
export function byLevel(run: CheckpointRun): Record<Level, LevelScore> {
  const out = { 1: { points: 0, max: 0 }, 2: { points: 0, max: 0 }, 3: { points: 0, max: 0 }, 4: { points: 0, max: 0 } } as Record<
    Level,
    LevelScore
  >;
  for (const r of run.results) {
    const it = itemById(r.id);
    if (!it) continue;
    out[it.level].points += r.points;
    out[it.level].max += r.max;
  }
  return out;
}

/** 按课程拆开一次测验的得分（期末测验用） */
export function byLesson(run: CheckpointRun): Record<string, LevelScore> {
  const out: Record<string, LevelScore> = {};
  for (const r of run.results) {
    const lesson = itemById(r.id)?.lesson;
    if (!lesson) continue;
    out[lesson] ??= { points: 0, max: 0 };
    out[lesson].points += r.points;
    out[lesson].max += r.max;
  }
  return out;
}

/** 这次关卡命中的误区，按出现次数从多到少 */
export function misconceptionsOf(run: CheckpointRun): { id: MisconceptionId; count: number }[] {
  const m = new Map<MisconceptionId, number>();
  for (const r of run.results) for (const t of r.tags) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].map(([id, count]) => ({ id, count })).sort((a, b) => b.count - a.count);
}

export const latestRun = (p: Progress, lesson: string): CheckpointRun | undefined => p.checkpoints[lesson]?.runs.at(-1);
