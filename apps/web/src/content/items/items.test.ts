import { countParams, REFERENCE_CONFIG } from "@looplab/core";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { LESSONS } from "../lessons";
import { MISCONCEPTIONS } from "../misconceptions";
import { gradeItem, isComplete, nextReview, quadrant } from "./grade";
import { ITEMS, itemById, itemsOfLesson } from "./index";
import type { Item, NumericItem, ShapeItem } from "./types";

const lessonIds = new Set(LESSONS.map((l) => l.id));
const tags = new Set(Object.keys(MISCONCEPTIONS));
const wrongSchema = z.object({ why: z.string().min(8), tag: z.string().refine((t) => tags.has(t), "未知误区标签") });
const baseSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  lesson: z.string().refine((l) => lessonIds.has(l), "未知课程"),
  level: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal(4)]),
  topic: z.string().min(2),
  hints: z.array(z.string().min(4)).min(1),
});

/** 题库的静态部分用 Zod 校验；可换数字的题另做 200 个种子的核对 */
describe("题库结构", () => {
  it("id 全站唯一", () => {
    expect(new Set(ITEMS.map((i) => i.id)).size).toBe(ITEMS.length);
  });
  it.each(ITEMS.map((i) => [i.id, i] as const))("%s 字段齐全", (_id, it) => {
    baseSchema.parse(it);
    if (it.kind === "choice") {
      expect(it.options[it.correct]?.wrong).toBeUndefined();
      it.options.forEach((o, i) => {
        if (i !== it.correct) wrongSchema.parse(o.wrong);
      });
    }
    if (it.kind === "bug") {
      expect(it.lines[it.bugLine]).toBeDefined();
      expect(it.lineNotes).toHaveLength(it.lines.length);
      it.lineNotes.forEach((n, i) => expect(i === it.bugLine ? n === "" : n.length > 4).toBe(true));
      it.fixes.forEach((o, i) => (i === it.correctFix ? expect(o.wrong).toBeUndefined() : wrongSchema.parse(o.wrong)));
    }
  });
  it("现有 15 道选择题全部带错因反馈（门槛 1）", () => {
    const diag = ["diag-matdim", "diag-broadcast", "diag-softmax", "diag-deriv", "diag-topk", "diag-share", "diag-prob"];
    const legacy = [...diag, "p0-p1", "d1-p1", "d2-p1", "d3-p1", "d4-p1", "d5-p1", "d6-p1", "d7-p1"];
    expect(legacy).toHaveLength(15);
    for (const id of legacy) {
      const it = itemById(id);
      expect(it?.kind).toBe("choice");
      if (it?.kind === "choice") expect(it.options.filter((o) => o.wrong).length).toBe(it.options.length - 1);
    }
  });
  it("课程正文引用的题目都在本课的 8 题里", () => {
    for (const l of LESSONS) {
      const refs = l.sections.flatMap((s) => s.blocks.filter((b) => b.kind === "item").map((b) => (b as { id: string }).id));
      expect(refs.length, l.id).toBeGreaterThan(0);
      for (const id of refs)
        expect(
          itemsOfLesson(l.id).map((x) => x.id),
          `${l.id} → ${id}`,
        ).toContain(id);
    }
  });
});

const SEEDS = Array.from({ length: 200 }, (_, i) => (i === 0 ? 0 : 1_000 + i * 7_919));

describe("可换数字的题：200 个种子", () => {
  it("d3-shape-scores：答案按独立公式 (B, h, N, N) 核对，陷阱不与答案重合", () => {
    const it = itemById("d3-shape-scores") as ShapeItem;
    for (const seed of SEEDS) {
      const v = it.variant(seed);
      const m = v.question.match(/\(B, N, d\) = \((\d+), (\d+), (\d+)\)\$，使用 \$h = (\d+)\$/);
      expect(m, v.question).not.toBeNull();
      const [B, N, d, h] = m!.slice(1).map(Number) as [number, number, number, number];
      expect(d % h).toBe(0);
      expect(v.answer).toEqual([B, h, N, N]);
      for (const t of v.traps) expect(t.shape).not.toEqual(v.answer);
      expect(gradeItem(it, seed, { kind: "shape", value: `(${B}, ${h}, ${N}, ${N})` }).correct).toBe(true);
      expect(gradeItem(it, seed, { kind: "shape", value: `(${B}, ${N}, ${h}, ${h})` }).wrongs[0]?.tag).toBe("transpose-heads");
      if (seed !== 0) expect(v.question).not.toBe(it.variant(0).question);
    }
  });
  it("d6-transfer：总参数与有效层数和 countParams 一致，并按独立写法复算", () => {
    const it = itemById("d6-transfer") as NumericItem;
    const { d, E, f, vocab: V } = REFERENCE_CONFIG;
    const block = 4 * d * d + 2 * d + 3 * E * d * f + d * E;
    for (const seed of SEEDS) {
      const v = it.variant(seed);
      const m = v.question.match(/Prelude (\d+)、Core (\d+)、Coda (\d+)、T = (\d+)/);
      const [pre, core, coda, T] = m!.slice(1).map(Number) as [number, number, number, number];
      const total = V * d + (pre + core + coda) * block + T * (2 * d + 1) + d;
      expect(v.fields.map((x) => x.answer)).toEqual([total, pre + core * T + coda]);
      expect(total).toBe(countParams({ ...REFERENCE_CONFIG, prelude: pre, core, coda, T }).total);
      for (const t of v.traps) expect(t.value).not.toBe(v.fields.find((x) => x.id === t.field)!.answer);
      expect(gradeItem(it, seed, { kind: "numeric", values: [total.toLocaleString("en-US"), String(pre + core * T + coda)] }).correct).toBe(
        true,
      );
    }
    expect(new Set(SEEDS.slice(1).map((seed) => it.variant(seed).question)).has(it.variant(0).question)).toBe(false);
    expect(it.variant(0).fields[0]!.answer).toBe(8_396_034);
    expect(it.variant(0).fields[1]!.answer).toBe(7);
  });
});

describe("判分细节", () => {
  const byId = (id: string) => itemById(id) as Item;
  it("选择题：错误选项返回它自己的误区", () => {
    const v = gradeItem(byId("d4-balance"), 0, { kind: "choice", choice: 2 });
    expect(v).toMatchObject({ ok: true, correct: false });
    expect(v.wrongs[0]!.tag).toBe("balance-norm-n");
  });
  it("数值题：无法解析时不判分；命中陷阱给出误区", () => {
    expect(gradeItem(byId("d6-transfer"), 0, { kind: "numeric", values: ["约八百万", "7"] }).ok).toBe(false);
    const v = gradeItem(byId("d6-transfer"), 0, { kind: "numeric", values: ["8,396,034", "4"] });
    expect(v).toMatchObject({ ok: true, correct: false, fields: [true, false] });
    expect(v.wrongs[0]!.tag).toBe("depth-ignores-t");
  });
  it("找错题：行号与改法都对才算对", () => {
    const it = byId("d3-bug-mask");
    expect(gradeItem(it, 0, { kind: "bug", line: 2, fix: 0 }).correct).toBe(true);
    const v = gradeItem(it, 0, { kind: "bug", line: 2, fix: 1 });
    expect(v.correct).toBe(false);
    expect(v.notes[0]).toBe("行号对了，改法不对。");
    expect(v.wrongs[0]!.tag).toBe("mask-after-softmax");
    expect(gradeItem(it, 0, { kind: "bug", line: 1, fix: 0 }).notes[0]).toContain("改法对了");
  });
  it("答案不完整时不能核对", () => {
    expect(isComplete(byId("d6-transfer"), { kind: "numeric", values: ["1", " "] })).toBe(false);
    expect(isComplete(byId("d3-bug-mask"), { kind: "bug", line: 2, fix: -1 })).toBe(false);
  });
  it("对错 × 信心决定复习间隔：误区与未学会 1 天，侥幸 3 天，巩固递增到 7 天", () => {
    const now = new Date("2026-11-29T00:00:00Z");
    const days = (e: { due: string }) => (Date.parse(e.due) - now.getTime()) / 86_400_000;
    expect(quadrant(false, "sure")).toBe("misconception");
    expect(nextReview(undefined, "misconception", [], now)).toMatchObject({ box: 1, flagged: true });
    expect(days(nextReview(undefined, "unlearned", [], now))).toBe(1);
    expect(days(nextReview(undefined, "lucky", [], now))).toBe(3);
    expect(days(nextReview(undefined, "consolidate", [], now))).toBe(7);
    expect(nextReview({ box: 1, due: "", flagged: true, tags: [] }, "consolidate", [], now).box).toBe(2);
  });
});
