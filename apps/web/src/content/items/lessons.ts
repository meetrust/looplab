import { DAY1 } from "./bank/day1";
import { DAY2 } from "./bank/day2";
import { DAY3 } from "./bank/day3";
import { DAY4 } from "./bank/day4";
import { DAY5 } from "./bank/day5";
import { DAY6 } from "./bank/day6";
import { DAY7 } from "./bank/day7";
import { PREP } from "./bank/prep";
import type { Item } from "./types";

/**
 * 课程题库：每课 8 题，L1 ×2、L2 ×3、L3 ×2、L4 ×1（单元测试核对）。
 * 课程正文里引用其中一部分作为课内练习；每课末尾的关卡测验使用全部 8 题，并换一组数字。
 */
export const LESSON_BANK: Record<string, Item[]> = {
  prep: PREP,
  day1: DAY1,
  day2: DAY2,
  day3: DAY3,
  day4: DAY4,
  day5: DAY5,
  day6: DAY6,
  day7: DAY7,
};

export const LESSON_ITEMS: Item[] = Object.values(LESSON_BANK).flat();
