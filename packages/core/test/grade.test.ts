import { describe, expect, it } from "vitest";
import {
  gradeEstimate,
  gradeNumeric,
  gradeOrder,
  gradeShape,
  hintFactor,
  mulberry32,
  parseNumber,
  parseShape,
  pick,
} from "../src/index.ts";

describe("parseNumber", () => {
  it.each([
    ["8,396,034", 8_396_034],
    ["8 396 034", 8_396_034],
    ["1.6e7", 1.6e7],
    ["1.6 × 10^7", 1.6e7],
    ["1.6x10^7", 1.6e7],
    ["1.6·10^{7}", 1.6e7],
    ["−0.25", -0.25],
    [".5", 0.5],
    ["0.98", 0.98],
  ])("“%s” → %d", (raw, v) => {
    expect(parseNumber(raw)).toEqual({ ok: true, value: v });
  });
  it.each(["", "abc", "1.2.3", "1e", "--3"])("“%s” 不是数", (raw) => {
    expect(parseNumber(raw).ok).toBe(false);
  });
});

describe("gradeNumeric", () => {
  it("整数题必须完全相等", () => {
    expect(gradeNumeric("8,396,034", 8_396_034, { integer: true })).toMatchObject({ ok: true, correct: true });
    expect(gradeNumeric("8396035", 8_396_034, { integer: true })).toMatchObject({ ok: true, correct: false });
  });
  it("默认相对误差 1e−3", () => {
    expect(gradeNumeric("0.9817", 0.98169)).toMatchObject({ correct: true });
    expect(gradeNumeric("0.98", 0.98169)).toMatchObject({ correct: false });
    expect(gradeNumeric("0.98", 0.98169, { abs: 0.005 })).toMatchObject({ correct: true });
  });
  it("解析失败时返回说明而不是判错", () => {
    expect(gradeNumeric("约 0.98", 0.98)).toEqual({ ok: false, error: "“约 0.98”不是一个数" });
  });
});

describe("shape", () => {
  it.each([
    ["(2, 4, 5, 5)", [2, 4, 5, 5]],
    ["[2,4,5,5]", [2, 4, 5, 5]],
    ["2 × 4 × 5 × 5", [2, 4, 5, 5]],
    ["torch.Size([2, 4])", [2, 4]],
    ["（2，4）", [2, 4]],
    ["(7,)", [7]],
  ])("解析 %s", (raw, dims) => {
    expect(parseShape(raw)).toEqual({ ok: true, value: dims });
  });
  it("拒绝非正整数维度", () => {
    expect(parseShape("(2, -1)").ok).toBe(false);
    expect(parseShape("(2, 0)").ok).toBe(false);
    expect(parseShape("(B, N)").ok).toBe(false);
  });
  it("给出第一个不同的维度", () => {
    expect(gradeShape("(2, 4, 5, 5)", [2, 4, 5, 5])).toMatchObject({ correct: true, firstMismatch: -1 });
    expect(gradeShape("(2, 5, 4, 4)", [2, 4, 5, 5])).toMatchObject({ correct: false, firstMismatch: 1 });
    expect(gradeShape("(2, 4, 5)", [2, 4, 5, 5])).toMatchObject({ correct: false, firstMismatch: 3 });
  });
});

describe("gradeOrder / gradeEstimate / hintFactor", () => {
  it("排序完全一致才算对", () => {
    expect(gradeOrder(["a", "b", "c"], ["a", "b", "c"])).toEqual({ correct: true, firstWrong: -1 });
    expect(gradeOrder(["a", "c", "b"], ["a", "b", "c"])).toEqual({ correct: false, firstWrong: 1 });
    expect(gradeOrder(["a", "b"], ["a", "b", "c"])).toEqual({ correct: false, firstWrong: 2 });
  });
  it("估算按对数尺度：2 倍内满分、10 倍内半分", () => {
    const e = 16_268_288;
    expect(gradeEstimate("1.6e7", e)).toMatchObject({ score: 1 });
    expect(gradeEstimate("9e6", e)).toMatchObject({ score: 1 });
    expect(gradeEstimate("5e6", e)).toMatchObject({ score: 0.5 });
    expect(gradeEstimate("1e9", e)).toMatchObject({ score: 0 });
    expect(gradeEstimate("0", e).ok).toBe(false);
  });
  it("提示代价：1 → 0.7 → 0.4 → 看答案 0", () => {
    expect([0, 1, 2, 3].map((h) => hintFactor(h))).toEqual([1, 0.7, 0.4, 0.4]);
    expect(hintFactor(0, true)).toBe(0);
  });
});

describe("mulberry32", () => {
  it("同一种子序列相同，不同种子不同，取值在 [0, 1)", () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const xs = Array.from({ length: 1000 }, () => a());
    expect(xs).toEqual(Array.from({ length: 1000 }, () => b()));
    expect(xs.every((x) => x >= 0 && x < 1)).toBe(true);
    expect(mulberry32(43)()).not.toBe(xs[0]);
    const r = mulberry32(7);
    const counts = [0, 0, 0];
    for (let i = 0; i < 3000; i++) counts[["x", "y", "z"].indexOf(pick(r, ["x", "y", "z"]))]! += 1;
    expect(Math.min(...counts)).toBeGreaterThan(850);
  });
});
