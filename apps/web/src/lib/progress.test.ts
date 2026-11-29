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
