/**
 * 本地学习记录（localStorage），带版本号、迁移与重置。
 * “浏览进度”（读过哪些章节）与“能力掌握”（完成标准自评、预测题、推导 / 实现任务）分开存放，
 * 界面上也分开显示：浏览不等于掌握，自评也不等于老师验证过的成绩。
 */
import { useSyncExternalStore } from "react";
import { itemById } from "@/content/items";
import type { ReviewEntry } from "@/content/items/grade";
import type { Answer, Confidence } from "@/content/items/types";
import type { MisconceptionId } from "@/content/misconceptions";

export const STORAGE_KEY = "looplab:progress";
export const BACKUP_KEY = "looplab:progress:backup";
export const CURRENT_VERSION = 2;

export type DrillState = "hinted" | "revealed" | "solved";

export interface LessonMastery {
  criteria: Record<string, boolean>;
  drills: Record<string, DrillState>;
}

/** 一次作答。只有一道题的第一次作答计分（scored），之后的作答与 v1 迁移来的作答都不计分。 */
export interface Attempt {
  at: string;
  seed: number;
  answer: Answer;
  correct: boolean;
  /** v1 迁移来的作答没有信心记录 */
  confidence: Confidence | null;
  /** 核对时已经看过几级提示 */
  hints: number;
  scored: boolean;
  /** 计分作答的得分系数（0–1）= 得分比例 × 提示系数；不计分时为 null */
  score: number | null;
  /** 得分比例（0–1）：估算题半分、分步推导按步。旧记录没有这个字段，按对 1 错 0 处理 */
  credit?: number;
  tags: MisconceptionId[];
  migrated?: true;
}

export interface ItemRecord {
  /** 已展开的提示级数 */
  hints: number;
  /** 当前这组数字的种子；0 是课程里写明的那组 */
  seed: number;
  attempts: Attempt[];
}

/** 关卡测验里一道题的结果 */
export interface CheckpointResult {
  id: string;
  seed: number;
  answer: Answer;
  confidence: Confidence;
  correct: boolean;
  credit: number;
  /** 得分 = 分值 × 得分比例；分值 L1 = 1、L2 = 2、L3 = 3、L4 = 4 */
  points: number;
  max: number;
  tags: MisconceptionId[];
}

export interface CheckpointRun {
  at: string;
  seed: number;
  results: CheckpointResult[];
  points: number;
  max: number;
}

/** 交卷前的草稿：答案随作答保存，刷新页面不丢 */
export interface CheckpointDraft {
  seed: number;
  started: string;
  answers: Record<string, { answer: Answer; confidence: Confidence | null }>;
}

export interface CheckpointRecord {
  draft: CheckpointDraft | null;
  runs: CheckpointRun[];
}

export interface Progress {
  version: typeof CURRENT_VERSION;
  updatedAt: string;
  last: { lesson: string; section?: string } | null;
  reading: Record<string, string[]>;
  mastery: Record<string, LessonMastery>;
  /** 题目作答记录，按题目 id */
  items: Record<string, ItemRecord>;
  /** 三格间隔复习队列，按题目 id */
  review: Record<string, ReviewEntry>;
  assessment: { scores: Record<string, number>; rebuilt: Record<string, boolean>; checklist: Record<string, boolean> };
  /** 打开过的实验 → 第一次打开的时间（ISO）。v1 之后新增的可选字段，旧记录读取时补空对象，无需迁移。 */
  labs: Record<string, string>;
  /** 每课关卡测验：草稿与历次成绩。v2 之后新增的可选字段，旧记录读取时补空对象，无需迁移。 */
  checkpoints: Record<string, CheckpointRecord>;
}

export function emptyProgress(): Progress {
  return {
    version: CURRENT_VERSION,
    updatedAt: new Date(0).toISOString(),
    last: null,
    reading: {},
    mastery: {},
    items: {},
    review: {},
    assessment: { scores: {}, rebuilt: {}, checklist: {} },
    labs: {},
    checkpoints: {},
  };
}

export type Migration = (old: Record<string, unknown>) => Record<string, unknown>;

export interface MigrateResult {
  progress: Progress;
  /** 无法读取或版本较新而被重置时为 true；原始数据会先备份到 BACKUP_KEY */
  reset: boolean;
  migratedFrom: number | null;
}

/** v1 的选择题答案迁移为一次“不计分”的作答：无法确认它是不是第一次作答。 */
function legacyAttempt(id: string, choice: number, hints: number, at: string): Attempt | null {
  const it = itemById(id);
  if (!it || it.kind !== "choice" || !Number.isInteger(choice) || !it.options[choice]) return null;
  const wrong = it.options[choice]!.wrong;
  return {
    at,
    seed: 0,
    answer: { kind: "choice", choice },
    correct: choice === it.correct,
    confidence: null,
    hints,
    scored: false,
    score: null,
    tags: wrong ? [wrong.tag] : [],
    migrated: true,
  };
}

/**
 * migrations[n] 把版本 n 的数据升级到 n + 1（返回完整对象）。
 * v1 → v2：首页诊断的答案与提示（diagnostic）和课内预测题（mastery.*.predictions）并入 items。
 */
export const MIGRATIONS: Record<number, Migration> = {
  1: (old) => {
    const at = typeof old.updatedAt === "string" ? old.updatedAt : new Date(0).toISOString();
    const items: Record<string, ItemRecord> = {};
    const diag = (old.diagnostic ?? {}) as { answers?: Record<string, number>; hints?: Record<string, number> };
    for (const [id, h] of Object.entries(diag.hints ?? {})) {
      if (itemById(`diag-${id}`)) items[`diag-${id}`] = { hints: Number(h) || 0, seed: 0, attempts: [] };
    }
    for (const [id, choice] of Object.entries(diag.answers ?? {})) {
      const key = `diag-${id}`;
      const a = legacyAttempt(key, choice, items[key]?.hints ?? 0, at);
      if (a) (items[key] ??= { hints: 0, seed: 0, attempts: [] }).attempts.push(a);
    }
    const mastery: Record<string, LessonMastery> = {};
    for (const [lesson, m] of Object.entries(
      (old.mastery ?? {}) as Record<string, Partial<LessonMastery> & { predictions?: Record<string, number> }>,
    )) {
      for (const [id, choice] of Object.entries(m.predictions ?? {})) {
        const a = legacyAttempt(id, choice, 0, at);
        if (a) items[id] = { hints: 0, seed: 0, attempts: [a] };
      }
      mastery[lesson] = { criteria: m.criteria ?? {}, drills: m.drills ?? {} };
    }
    const { diagnostic: _diagnostic, ...rest } = old;
    return { ...rest, mastery, items, review: {} };
  },
};

export function migrate(raw: string | null, migrations: Record<number, Migration> = MIGRATIONS, current = CURRENT_VERSION): MigrateResult {
  if (raw === null) return { progress: emptyProgress(), reset: false, migratedFrom: null };
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
    if (typeof data !== "object" || data === null || Array.isArray(data)) throw new Error("not an object");
  } catch {
    return { progress: emptyProgress(), reset: true, migratedFrom: null };
  }
  let v = typeof data.version === "number" ? data.version : 0;
  const from = v;
  if (v > current) return { progress: emptyProgress(), reset: true, migratedFrom: null };
  while (v < current) {
    const step = migrations[v];
    if (!step) return { progress: emptyProgress(), reset: true, migratedFrom: null };
    data = { ...step(data), version: v + 1 };
    v += 1;
  }
  const base = emptyProgress();
  const p = { ...base, ...data } as Progress;
  p.assessment = { ...base.assessment, ...p.assessment };
  p.labs = { ...p.labs };
  p.items = { ...p.items };
  p.review = { ...p.review };
  p.checkpoints = { ...p.checkpoints };
  return { progress: p, reset: false, migratedFrom: from === current ? null : from };
}

// ---------- store ----------
let state: Progress = emptyProgress();
let loaded = false;
let lastReset = false;
const listeners = new Set<() => void>();
const SERVER_SNAPSHOT = emptyProgress();

function load() {
  if (loaded || typeof window === "undefined") return;
  loaded = true;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const r = migrate(raw);
    // 重置或升级前先备份原始数据
    if ((r.reset || r.migratedFrom !== null) && raw !== null) window.localStorage.setItem(BACKUP_KEY, raw);
    lastReset = r.reset;
    state = r.progress;
  } catch {
    state = emptyProgress();
  }
}

function persist() {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // 隐私模式或配额已满时只保留内存状态
  }
}

export function update(fn: (draft: Progress) => void) {
  load();
  const next: Progress = structuredClone(state);
  fn(next);
  next.updatedAt = new Date().toISOString();
  state = next;
  persist();
  for (const l of listeners) l();
}

export function resetProgress() {
  state = emptyProgress();
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 同上
  }
  for (const l of listeners) l();
}

function subscribe(l: () => void) {
  listeners.add(l);
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) {
      loaded = false;
      load();
      l();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(l);
    window.removeEventListener("storage", onStorage);
  };
}

export function useProgress(): Progress {
  return useSyncExternalStore(
    subscribe,
    () => {
      load();
      return state;
    },
    () => SERVER_SNAPSHOT,
  );
}

export function wasReset() {
  load();
  return lastReset;
}

export function lessonMastery(p: Progress, id: string): LessonMastery {
  return p.mastery[id] ?? { criteria: {}, drills: {} };
}

export function ensureMastery(p: Progress, id: string): LessonMastery {
  p.mastery[id] ??= { criteria: {}, drills: {} };
  return p.mastery[id]!;
}

// ---------- 题目作答 ----------
const EMPTY_RECORD: ItemRecord = { hints: 0, seed: 0, attempts: [] };

export function itemRecord(p: Progress, id: string): ItemRecord {
  return p.items[id] ?? EMPTY_RECORD;
}

function ensureItem(d: Progress, id: string): ItemRecord {
  d.items[id] ??= { hints: 0, seed: 0, attempts: [] };
  return d.items[id]!;
}

/** 展开下一级提示（最多 max 级） */
export function showHint(id: string, max: number) {
  update((d) => {
    const r = ensureItem(d, id);
    r.hints = Math.min(max, r.hints + 1);
  });
}

/** 换一组数字：新种子（非 0），之后的作答用这组数字 */
export function newVariant(id: string) {
  update((d) => {
    let seed = 0;
    while (seed === 0) seed = Math.floor(Math.random() * 2 ** 31);
    ensureItem(d, id).seed = seed;
  });
}

/** 记录一次作答，并更新复习队列 */
export function recordAttempt(id: string, a: Omit<Attempt, "at" | "scored" | "score">, score: number, review: ReviewEntry) {
  update((d) => {
    const r = ensureItem(d, id);
    const scored = r.attempts.length === 0;
    r.attempts.push({ ...a, at: new Date().toISOString(), scored, score: scored ? score : null });
    d.review[id] = review;
  });
}

// ---------- 关卡测验 ----------
const EMPTY_CHECKPOINT: CheckpointRecord = { draft: null, runs: [] };

export function checkpointRecord(p: Progress, lesson: string): CheckpointRecord {
  return p.checkpoints[lesson] ?? EMPTY_CHECKPOINT;
}

function ensureCheckpoint(d: Progress, lesson: string): CheckpointRecord {
  d.checkpoints[lesson] ??= { draft: null, runs: [] };
  return d.checkpoints[lesson]!;
}

/** 开始（或重新开始）一次关卡：新的种子，清空草稿 */
export function startCheckpoint(lesson: string) {
  update((d) => {
    let seed = 0;
    while (seed === 0) seed = Math.floor(Math.random() * 2 ** 31);
    ensureCheckpoint(d, lesson).draft = { seed, started: new Date().toISOString(), answers: {} };
  });
}

export function saveCheckpointAnswer(lesson: string, id: string, answer: Answer, confidence: Confidence | null) {
  update((d) => {
    const draft = ensureCheckpoint(d, lesson).draft;
    if (draft) draft.answers[id] = { answer, confidence };
  });
}

/** 交卷：保存这次成绩，清空草稿，并把每道题放进复习队列 */
export function submitCheckpoint(lesson: string, run: CheckpointRun, review: Record<string, ReviewEntry>) {
  update((d) => {
    const r = ensureCheckpoint(d, lesson);
    r.runs.push(run);
    r.draft = null;
    Object.assign(d.review, review);
  });
}

export function discardCheckpoint(lesson: string) {
  update((d) => {
    ensureCheckpoint(d, lesson).draft = null;
  });
}

/** 记录第一次打开某个实验；已记录过就不写入，避免每次访问都改动 updatedAt。 */
export function markLabOpened(id: string) {
  load();
  if (state.labs[id]) return;
  update((d) => {
    d.labs[id] = new Date().toISOString();
  });
}

/** 在事件处理或 effect 里读取当前记录（不订阅变化）；渲染中请用 useProgress。 */
export function getProgress(): Progress {
  load();
  return state;
}
