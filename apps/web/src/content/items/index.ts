import { DIAGNOSTIC } from "./diagnostic";
import { LESSON_BANK, LESSON_ITEMS } from "./lessons";
import type { Item } from "./types";

export { DIAGNOSTIC } from "./diagnostic";
export * from "./types";

/** 全部题目：首页诊断 + 课内题。id 全站唯一（单元测试核对）。 */
export const ITEMS: Item[] = [...DIAGNOSTIC, ...LESSON_ITEMS];

const BY_ID = new Map(ITEMS.map((it) => [it.id, it]));
export const itemById = (id: string): Item | undefined => BY_ID.get(id);
/** 一课的 8 道题（关卡测验用这一组；不含首页诊断题） */
export const itemsOfLesson = (lesson: string): Item[] => LESSON_BANK[lesson] ?? [];
export { LESSON_BANK, LESSON_ITEMS };
