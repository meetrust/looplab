/**
 * 第 3 阶段：复习到期逻辑、自适应诊断的出题顺序、期末测验的选题与评估页总分（门槛 3）。
 * 日期一律用本地时间构造，与界面按“日历日”判断到期的方式一致。
 */
import { describe, expect, it } from "vitest";
import { maxPoints, scoreSet } from "./checkpoint";
import { DIAG_TOPICS, DIAGNOSTIC, diagnosticSequence, type FirstResult, topicVerdict } from "./diagnostic";
import { assessmentTotal, EXAM_WEIGHT, examItems } from "./exam";
import { nextReview, quadrant, type ReviewEntry } from "./grade";
import { itemById, LESSON_BANK } from "./index";
import { dayLabel, dueQueue, isDue, reviewStats } from "./review";
import type { Answer, Item } from "./types";

const at = (d: number, h = 9) => new Date(2026, 10, d, h, 0, 0);
const entry = (due: Date, box: 1 | 2 | 3 = 1, flagged = false): ReviewEntry => ({ box, due: due.toISOString(), flagged, tags: [] });

describe("复习到期（按日历日）", () => {
  it("到期时间在今天之内（哪怕是今晚）就算今天要复习；明天的不算", () => {
    expect(isDue(entry(at(29, 22)), at(29, 8))).toBe(true);
    expect(isDue(entry(at(28, 23)), at(29, 0))).toBe(true);
    expect(isDue(entry(at(30, 0)), at(29, 23))).toBe(false);
    expect(isDue({ box: 1, due: "坏数据", flagged: false, tags: [] }, at(29))).toBe(true);
  });

  it("昨晚 22:00 答错的题，今早就到期；答对且有把握的题 7 天后才到期", () => {
    const answered = at(28, 22);
    const wrong = nextReview(undefined, quadrant(false, "unsure"), [], answered);
    expect(wrong.box).toBe(1);
    expect(isDue(wrong, at(29, 7))).toBe(true);
    expect(isDue(wrong, at(28, 23))).toBe(false);
    const sure = nextReview(undefined, quadrant(true, "sure"), [], answered);
    expect(sure.box).toBe(3);
    expect(isDue(sure, at(30 + 4))).toBe(false);
    expect(isDue(sure, new Date(2026, 11, 5, 8))).toBe(true);
  });

  it("三格的升降：答对且有把握逐格上升，答对没把握回到 3 天格，答错回到 1 天格", () => {
    let e: ReviewEntry | undefined;
    const now = at(1);
    e = nextReview(e, "misconception", ["matmul-shape"], now);
    expect(e).toMatchObject({ box: 1, flagged: true, tags: ["matmul-shape"] });
    e = nextReview(e, "consolidate", [], now);
    expect(e).toMatchObject({ box: 2, flagged: false });
    e = nextReview(e, "consolidate", [], now);
    expect(e.box).toBe(3);
    e = nextReview(e, "consolidate", [], now);
    expect(e.box).toBe(3);
    e = nextReview(e, "lucky", [], now);
    expect(e.box).toBe(2);
    e = nextReview(e, "unlearned", [], now);
    expect(e.box).toBe(1);
  });

  it("今天的清单：误区在前，其次 1 天格在前，再按到期时间；题库里没有的题不出现", () => {
    const now = at(29, 12);
    const review: Record<string, ReviewEntry> = {
      "d1-p1": entry(at(27), 2),
      "d2-p1": entry(at(29, 8), 1),
      "d3-p1": entry(at(28), 3, true),
      "d4-p1": entry(at(26), 1),
      "d5-p1": entry(at(30), 1),
      已删除的题: entry(at(20), 1),
    };
    expect(dueQueue(review, now)).toEqual(["d3-p1", "d4-p1", "d2-p1", "d1-p1"]);
    const s = reviewStats(review, now);
    expect(s).toMatchObject({ due: 4, flagged: 1, total: 5, boxes: [3, 1, 1] });
    expect(s.next?.count).toBe(1);
    expect(dayLabel(s.next!.day, now)).toBe("明天");
    expect(dayLabel(at(29), now)).toBe("今天");
    expect(dayLabel(at(26 + 7 + 1), at(29))).toBe("5 天后");
    expect(dayLabel(new Date(2026, 11, 25), at(29))).toBe("12 月 25 日");
    expect(reviewStats({}, now)).toMatchObject({ due: 0, total: 0, next: null });
  });
});

describe("自适应诊断", () => {
  it("12 道题、6 个主题；每个主题一道主题题、一道更基础的追问题", () => {
    expect(DIAGNOSTIC).toHaveLength(12);
    expect(DIAG_TOPICS).toHaveLength(6);
    const ids = DIAG_TOPICS.flatMap((t) => [t.main, t.probe]);
    expect(new Set(ids)).toEqual(new Set(DIAGNOSTIC.map((d) => d.id)));
    for (const t of DIAG_TOPICS) {
      const main = itemById(t.main)!;
      const probe = itemById(t.probe)!;
      expect(probe.level, t.id).toBeLessThan(main.level);
      expect(probe.level).toBe(1);
    }
  });

  const results =
    (m: Record<string, boolean>): FirstResult =>
    (id) =>
      id in m ? { first: m[id]! } : null;

  it("没作答时只出 6 道主题题；主题题答错才在它后面插入追问", () => {
    expect(diagnosticSequence(results({})).map((s) => s.id)).toEqual(DIAG_TOPICS.map((t) => t.main));
    const seq = diagnosticSequence(results({ "diag-broadcast": false, "diag-deriv": true }));
    expect(seq.slice(0, 4).map((s) => [s.id, s.role])).toEqual([
      ["diag-broadcast", "main"],
      ["diag-matdim", "probe"],
      ["diag-deriv", "main"],
      ["diag-lse", "main"],
    ]);
    expect(seq).toHaveLength(7);
    // 旧版本迁移来的追问题作答也保留在序列里
    expect(diagnosticSequence(results({ "diag-matdim": true })).map((s) => s.id)).toContain("diag-matdim");
  });

  it("主题结论：掌握 / 待追问 / 细节没吃透 / 基础没学过", () => {
    const t = DIAG_TOPICS[0]!;
    expect(topicVerdict(t, results({}))).toBe("open");
    expect(topicVerdict(t, results({ [t.main]: true }))).toBe("mastered");
    expect(topicVerdict(t, results({ [t.main]: false }))).toBe("pending");
    expect(topicVerdict(t, results({ [t.main]: false, [t.probe]: true }))).toBe("slip");
    expect(topicVerdict(t, results({ [t.main]: false, [t.probe]: false }))).toBe("gap");
  });
});

describe("期末测验与评估页总分", () => {
  it("每次 16 题：每课一道 L3 与本课的 L4，L3 按种子轮换；满分 56", () => {
    for (const seed of [0, 1, 7, 123_456]) {
      const items = examItems(seed);
      expect(items).toHaveLength(16);
      expect(new Set(items.map((i) => i.id)).size).toBe(16);
      for (const [lesson, bank] of Object.entries(LESSON_BANK)) {
        const mine = items.filter((it) => it.lesson === lesson);
        expect(mine.map((it) => it.level).sort()).toEqual([3, 4]);
        for (const it of mine) expect(bank).toContain(it);
      }
      expect(maxPoints(items)).toBe(56);
    }
    expect(examItems(0).map((i) => i.id)).not.toEqual(examItems(1).map((i) => i.id));
  });

  it("全对 56 分折算 30 分；评估页总分 = 期末测验 + 自评 × 0.7", () => {
    const seed = 42;
    const items = examItems(seed);
    const answers = Object.fromEntries(items.map((it, i) => [it.id, { answer: right(it, seedOf(seed, i)), confidence: "sure" as const }]));
    const { run } = scoreSet(items, seed, answers);
    expect(run).toMatchObject({ points: 56, max: 56 });
    expect(assessmentTotal(100, run)).toEqual({ self: 70, exam: 30, total: 100 });
    expect(assessmentTotal(80, { points: 28, max: 56 })).toEqual({ self: 56, exam: 15, total: 71 });
    expect(assessmentTotal(85, undefined)).toEqual({ self: 59.5, exam: null, total: 59.5 });
    expect(assessmentTotal(150, { points: 10, max: 56 }).self).toBe(70);
    expect(assessmentTotal(0, { points: 10, max: 56 }).exam).toBeCloseTo(5.4, 5);
    expect(EXAM_WEIGHT).toBe(30);
  });
});

import { itemSeed } from "./checkpoint";
const seedOf = itemSeed;

function right(it: Item, seed: number): Answer {
  switch (it.kind) {
    case "choice":
      return { kind: "choice", choice: it.correct };
    case "numeric":
      return { kind: "numeric", values: it.variant(seed).fields.map((f) => String(f.answer)) };
    case "shape":
      return { kind: "shape", value: `(${it.variant(seed).answer.join(", ")})` };
    case "bug":
      return { kind: "bug", line: it.bugLine, fix: it.correctFix };
    case "order":
      return { kind: "order", order: it.cards.map((c) => c.id) };
    case "estimate":
      return { kind: "estimate", value: String(it.variant(seed).answer) };
    case "steps":
      return { kind: "steps", picks: it.steps.map((s) => s.correct), tried: it.steps.map(() => []), done: 0 };
    case "pee": {
      const v = it.variant(seed);
      return { kind: "pee", predict: String(v.predict.answer), locked: true, reached: true, choice: v.correct };
    }
  }
}
