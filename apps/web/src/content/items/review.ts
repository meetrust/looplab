import type { ReviewEntry } from "./grade";
import { itemById } from "./index";

/**
 * 三格间隔复习的到期逻辑（纯函数，便于单元测试）。
 * 按“日历日”判断到期：昨天晚上 22:00 答的题，到期时间是今天 22:00，但今天一早就算“今天要复习”。
 */
export function dayStart(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

export function isDue(e: ReviewEntry, now = new Date()): boolean {
  const due = new Date(e.due);
  if (Number.isNaN(due.getTime())) return true;
  return dayStart(due).getTime() <= dayStart(now).getTime();
}

/**
 * 今天要复习的题：只含题库里还存在的题。
 * 顺序：有把握却答错的误区在前，其次格子小的（1 天格）在前，再按到期时间从早到晚，最后按 id 保证稳定。
 */
export function dueQueue(review: Record<string, ReviewEntry>, now = new Date()): string[] {
  return Object.entries(review)
    .filter(([id, e]) => itemById(id) && isDue(e, now))
    .sort(([a, x], [b, y]) => {
      if (x.flagged !== y.flagged) return x.flagged ? -1 : 1;
      if (x.box !== y.box) return x.box - y.box;
      const d = Date.parse(x.due) - Date.parse(y.due);
      return d !== 0 ? d : a.localeCompare(b);
    })
    .map(([id]) => id);
}

export interface ReviewStats {
  /** 今天到期 */
  due: number;
  /** 今天到期的题里，有把握却答错的误区 */
  flagged: number;
  /** 复习队列里的全部题目 */
  total: number;
  /** 三个格子里各有几题（1 天、3 天、7 天） */
  boxes: [number, number, number];
  /** 今天之后最早的一个复习日，以及那天到期的题数 */
  next: { day: Date; count: number } | null;
}

export function reviewStats(review: Record<string, ReviewEntry>, now = new Date()): ReviewStats {
  const entries = Object.entries(review).filter(([id]) => itemById(id));
  const today = dayStart(now).getTime();
  const due = entries.filter(([, e]) => isDue(e, now));
  const later = new Map<number, number>();
  for (const [, e] of entries) {
    const d = dayStart(new Date(e.due)).getTime();
    if (d > today) later.set(d, (later.get(d) ?? 0) + 1);
  }
  const first = [...later.keys()].sort((a, b) => a - b)[0];
  const boxes: [number, number, number] = [0, 0, 0];
  for (const [, e] of entries) boxes[e.box - 1] = boxes[e.box - 1]! + 1;
  return {
    due: due.length,
    flagged: due.filter(([, e]) => e.flagged).length,
    total: entries.length,
    boxes,
    next: first === undefined ? null : { day: new Date(first), count: later.get(first)! },
  };
}

/** “明天”“3 天后”“12 月 5 日”：相对今天的日历日说法 */
export function dayLabel(day: Date, now = new Date()): string {
  const diff = Math.round((dayStart(day).getTime() - dayStart(now).getTime()) / 86_400_000);
  if (diff <= 0) return "今天";
  if (diff === 1) return "明天";
  if (diff <= 7) return `${diff} 天后`;
  return `${day.getMonth() + 1} 月 ${day.getDate()} 日`;
}
