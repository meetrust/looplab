import type { Lesson } from "../types";
import { day1 } from "./day1";
import { day2 } from "./day2";
import { day3 } from "./day3";
import { day4 } from "./day4";
import { day5 } from "./day5";
import { day6 } from "./day6";
import { day7 } from "./day7";
import { prep } from "./prep";

/** 课程顺序：预备模块（可选）+ Day 1–7。允许直接进入任意章节，不强制线性解锁。 */
export const LESSONS: Lesson[] = [prep, day1, day2, day3, day4, day5, day6, day7];

export const lessonById = (id: string) => LESSONS.find((l) => l.id === id);

export function neighbors(id: string): { prev?: Lesson; next?: Lesson } {
  const i = LESSONS.findIndex((l) => l.id === id);
  return { prev: i > 0 ? LESSONS[i - 1] : undefined, next: i >= 0 && i < LESSONS.length - 1 ? LESSONS[i + 1] : undefined };
}

export const totalMinutes = () => LESSONS.filter((l) => !l.optional).reduce((a, l) => a + l.minutes, 0);
