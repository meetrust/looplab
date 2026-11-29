import { DIAGNOSTIC } from "./diagnostic";
import { LESSON_ITEMS } from "./lessons";
import type { Item } from "./types";

export { DIAGNOSTIC } from "./diagnostic";
export * from "./types";

/** 全部题目：首页诊断 + 课内题。id 全站唯一（单元测试核对）。 */
export const ITEMS: Item[] = [...DIAGNOSTIC, ...LESSON_ITEMS];

const BY_ID = new Map(ITEMS.map((it) => [it.id, it]));
export const itemById = (id: string): Item | undefined => BY_ID.get(id);
export const itemsOfLesson = (lesson: string) => LESSON_ITEMS.filter((it) => it.lesson === lesson);
