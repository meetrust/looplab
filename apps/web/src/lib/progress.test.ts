import { describe, expect, it } from "vitest";
import { CURRENT_VERSION, emptyProgress, migrate } from "./progress";

describe("progress migrate", () => {
  it("无数据时返回空记录", () => {
    const r = migrate(null);
    expect(r.reset).toBe(false);
    expect(r.progress.version).toBe(CURRENT_VERSION);
  });
  it("当前版本原样读取并补齐缺失字段", () => {
    const saved = { ...emptyProgress(), reading: { day3: ["intuition"] }, assessment: undefined };
    const r = migrate(JSON.stringify(saved));
    expect(r.progress.reading.day3).toEqual(["intuition"]);
    expect(r.progress.assessment.scores).toEqual({});
  });
  it("损坏的 JSON 与非对象被重置", () => {
    expect(migrate("{oops").reset).toBe(true);
    expect(migrate("[1,2]").reset).toBe(true);
  });
  it("比当前更新的版本不被误读，而是重置（调用方先备份原数据）", () => {
    expect(migrate(JSON.stringify({ version: CURRENT_VERSION + 1 })).reset).toBe(true);
  });
  it("按迁移表逐版本升级", () => {
    // 测试专用的假想旧格式：v1 只记录 done 列表，v2 改为 reading 映射
    const migrations = {
      1: (old: Record<string, unknown>) => ({ reading: Object.fromEntries((old.done as string[]).map((id) => [id, ["intuition"]])) }),
    };
    const r = migrate(JSON.stringify({ version: 1, done: ["day1", "day2"] }), migrations, 2);
    expect(r.migratedFrom).toBe(1);
    expect(r.progress.reading).toEqual({ day1: ["intuition"], day2: ["intuition"] });
    expect(r.progress.version).toBe(2);
  });
  it("缺少某一步迁移时重置", () => {
    expect(migrate(JSON.stringify({ version: 0 }), {}, 1).reset).toBe(true);
  });
});

describe("v1 → v2 迁移", () => {
  const v1 = {
    version: 1,
    updatedAt: "2026-11-28T10:00:00.000Z",
    last: { lesson: "day3" },
    reading: { day3: ["intuition"] },
    mastery: { day4: { criteria: { route: true }, predictions: { "d4-p1": 3 }, drills: { "d4-top1": "solved" } } },
    diagnostic: { answers: { matdim: 0, topk: 2 }, hints: { topk: 1, softmax: 2 } },
    assessment: { scores: { s1: 10 }, rebuilt: {}, checklist: {} },
    labs: { moe: "2026-11-28T09:00:00.000Z" },
  };
  const r = migrate(JSON.stringify(v1));

  it("升级到 v2，保留浏览、自评、实验与评估记录", () => {
    expect(r.migratedFrom).toBe(1);
    expect(r.reset).toBe(false);
    expect(r.progress.version).toBe(2);
    expect(r.progress.reading.day3).toEqual(["intuition"]);
    expect(r.progress.mastery.day4).toEqual({ criteria: { route: true }, drills: { "d4-top1": "solved" } });
    expect(r.progress.assessment.scores.s1).toBe(10);
    expect(r.progress.labs.moe).toBe("2026-11-28T09:00:00.000Z");
    expect("diagnostic" in r.progress).toBe(false);
  });

  it("诊断答案变成不计分的作答，并按题库判对错、带上误区标签", () => {
    const matdim = r.progress.items["diag-matdim"]!;
    expect(matdim.attempts).toHaveLength(1);
    expect(matdim.attempts[0]).toMatchObject({ correct: true, scored: false, score: null, confidence: null, migrated: true, tags: [] });
    const topk = r.progress.items["diag-topk"]!;
    expect(topk.hints).toBe(1);
    expect(topk.attempts[0]).toMatchObject({ correct: false, hints: 1, tags: ["topk-renorm"], at: "2026-11-28T10:00:00.000Z" });
    expect(r.progress.items["diag-softmax"]).toEqual({ hints: 2, seed: 0, attempts: [] });
  });

  it("课内预测题答案并入 items", () => {
    expect(r.progress.items["d4-p1"]!.attempts[0]).toMatchObject({
      answer: { kind: "choice", choice: 3 },
      correct: false,
      tags: ["moe-dispatch-count"],
    });
    expect(r.progress.review).toEqual({});
  });

  it("题库里找不到的旧答案被丢弃而不是报错", () => {
    const odd = migrate(JSON.stringify({ ...v1, diagnostic: { answers: { gone: 1, matdim: 9 }, hints: {} } }));
    expect(odd.reset).toBe(false);
    expect(odd.progress.items["diag-gone"]).toBeUndefined();
    expect(odd.progress.items["diag-matdim"]).toBeUndefined();
  });
});
