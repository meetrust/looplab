import { countParams, REFERENCE_CONFIG, REFERENCE_TOTAL } from "@looplab/core";
import { describe, expect, it } from "vitest";
import { referenceStages } from "./reference-stages";

describe("首页 FIG.01 的分段数据", () => {
  const { stages, stored, exec } = referenceStages();
  const p = countParams(REFERENCE_CONFIG);

  it("存储参数五段之和等于 PyTorch 计数 8,396,034", () => {
    expect(stages.reduce((a, s) => a + s.stored, 0)).toBe(REFERENCE_TOTAL);
    expect(stored).toBe(REFERENCE_TOTAL);
  });

  it("每 token 执行参数五段之和等于 executedPerToken（与 Architecture Builder 同口径）", () => {
    expect(stages.reduce((a, s) => a + s.exec, 0)).toBe(p.executedPerToken);
    expect(exec).toBe(p.executedPerToken);
  });

  it("循环核心的执行量大于存储量，稀疏专家让独立 Block 的执行量小于存储量", () => {
    const core = stages.find((s) => s.id === "core")!;
    const pre = stages.find((s) => s.id === "pre")!;
    expect(core.exec).toBeGreaterThan(core.stored);
    expect(pre.exec).toBeLessThan(pre.stored);
  });
});
