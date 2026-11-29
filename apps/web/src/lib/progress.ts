/**
 * 本地学习记录（localStorage），带版本号、迁移与重置。
 * “浏览进度”（读过哪些章节）与“能力掌握”（完成标准自评、预测题、推导 / 实现任务）分开存放，
 * 界面上也分开显示：浏览不等于掌握，自评也不等于老师验证过的成绩。
 */
import { useSyncExternalStore } from "react";

export const STORAGE_KEY = "looplab:progress";
export const BACKUP_KEY = "looplab:progress:backup";
export const CURRENT_VERSION = 1;

export type DrillState = "hinted" | "revealed" | "solved";

export interface LessonMastery {
  criteria: Record<string, boolean>;
  predictions: Record<string, number>;
  drills: Record<string, DrillState>;
}

export interface Progress {
  version: typeof CURRENT_VERSION;
  updatedAt: string;
  last: { lesson: string; section?: string } | null;
  reading: Record<string, string[]>;
  mastery: Record<string, LessonMastery>;
  diagnostic: { answers: Record<string, number>; hints: Record<string, number> };
  assessment: { scores: Record<string, number>; rebuilt: Record<string, boolean>; checklist: Record<string, boolean> };
}

export function emptyProgress(): Progress {
  return {
    version: CURRENT_VERSION,
    updatedAt: new Date(0).toISOString(),
    last: null,
    reading: {},
    mastery: {},
    diagnostic: { answers: {}, hints: {} },
    assessment: { scores: {}, rebuilt: {}, checklist: {} },
  };
}

export type Migration = (old: Record<string, unknown>) => Record<string, unknown>;

export interface MigrateResult {
  progress: Progress;
  /** 无法读取或版本较新而被重置时为 true；原始数据会先备份到 BACKUP_KEY */
  reset: boolean;
  migratedFrom: number | null;
}

/** migrations[n] 把版本 n 的数据升级到 n + 1。当前只有 v1，表为空；机制由单元测试覆盖。 */
export function migrate(raw: string | null, migrations: Record<number, Migration> = {}, current = CURRENT_VERSION): MigrateResult {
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
  p.diagnostic = { ...base.diagnostic, ...p.diagnostic };
  p.assessment = { ...base.assessment, ...p.assessment };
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
    if (r.reset && raw !== null) window.localStorage.setItem(BACKUP_KEY, raw);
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
  return p.mastery[id] ?? { criteria: {}, predictions: {}, drills: {} };
}

export function ensureMastery(p: Progress, id: string): LessonMastery {
  p.mastery[id] ??= { criteria: {}, predictions: {}, drills: {} };
  return p.mastery[id]!;
}
