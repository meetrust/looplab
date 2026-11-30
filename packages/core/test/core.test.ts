import { describe, expect, it } from "vitest";
import {
  ShapeError,
  add,
  attention,
  attentionFromQKV,
  broadcastShape,
  changedRows,
  combine,
  combineDenseReference,
  countLoopParams,
  countParams,
  crossEntropy,
  estimateBudget,
  gradientStep,
  logSumExp,
  matmul,
  multiHead,
  naiveSoftmax,
  parseMatrix,
  REFERENCE_CONFIG,
  REFERENCE_TOTAL,
  rmsnorm,
  rope,
  route,
  RoutingError,
  runLoop,
  scalarChain,
  softmax,
  softmaxTrace,
  swiglu,
  topK,
  transpose,
  validateConfig,
  runLinearLoop,
  broadcastAlign,
  formatDims,
  numel,
  gradAfterBackwards,
  loopExpertUsage,
  meanStd,
  standardError,
} from "../src/index.ts";

describe("tensor", () => {
  it("矩阵乘法与手算一致", () => {
    expect(
      matmul(
        [
          [1, 2],
          [3, 4],
        ],
        [
          [5, 6],
          [7, 8],
        ],
      ),
    ).toEqual([
      [19, 22],
      [43, 50],
    ]);
  });
  it("内维不一致时给出带形状的中文错误", () => {
    expect(() => matmul([[1, 2, 3]], [[1, 2]])).toThrowError(ShapeError);
    expect(() => matmul([[1, 2, 3]], [[1, 2]])).toThrowError(/\(1, 3\).*\(1, 2\)/);
  });
  it("广播遵循 NumPy 规则", () => {
    expect(broadcastShape([3, 1], [1, 4])).toEqual([3, 4]);
    expect(broadcastShape([2, 3], [1, 3])).toEqual([2, 3]);
    expect(() => broadcastShape([2, 3], [3, 2])).toThrowError(/无法广播/);
    expect(add([[1], [2]], [[10, 20]])).toEqual([
      [11, 21],
      [12, 22],
    ]);
  });
  it("转置的转置还原", () => {
    const a = [
      [1, 2, 3],
      [4, 5, 6],
    ];
    expect(transpose(transpose(a))).toEqual(a);
  });
  it("解析输入并报告不规则行", () => {
    expect(parseMatrix("1 2; 3 4")).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(parseMatrix("1，2\n3,4")).toEqual([
      [1, 2],
      [3, 4],
    ]);
    expect(() => parseMatrix("1 2; 3")).toThrowError(/每行长度必须相同/);
    expect(() => parseMatrix("1 x")).toThrowError(/不是数字/);
  });
});

describe("softmax 与交叉熵", () => {
  it("概率和为 1 且保序", () => {
    const p = softmax([1, 2, 3]);
    expect(p.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
    expect(p[2]).toBeGreaterThan(p[1]!);
  });
  it("极端输入保持有限值，朴素实现会溢出", () => {
    const z = [1000, 999, -1000];
    const p = softmax(z);
    p.forEach((v) => expect(Number.isFinite(v)).toBe(true));
    expect(p[0]! / p[1]!).toBeCloseTo(Math.E, 9);
    expect(naiveSoftmax(z).some(Number.isNaN)).toBe(true);
    const ce = crossEntropy([1e4, 0, -1e4], 2);
    expect(Number.isFinite(ce.loss)).toBe(true);
    expect(ce.loss).toBeCloseTo(2e4, 6);
  });
  it("CE = logsumexp − z_y，梯度 = p − onehot", () => {
    const z = [2, 1, 0.1];
    const r = crossEntropy(z, 0);
    expect(r.loss).toBeCloseTo(logSumExp(z) - 2, 12);
    expect(r.loss).toBeCloseTo(-Math.log(softmax(z)[0]!), 12);
    expect(r.gradLogits.reduce((a, b) => a + b)).toBeCloseTo(0, 12);
    expect(r.gradLogits[0]).toBeCloseTo(softmax(z)[0]! - 1, 12);
  });
  it("温度：τ → 大时趋于均匀", () => {
    const p = softmaxTrace([3, 0, 0], 1e6).probs;
    p.forEach((v) => expect(v).toBeCloseTo(1 / 3, 5));
    expect(() => softmax([1], 0)).toThrowError();
  });
  it("标签越界报错", () => {
    expect(() => crossEntropy([1, 2], 2)).toThrowError(/超出范围/);
  });
});

describe("梯度", () => {
  it("解析梯度与中心差分一致，并且一步下降减小损失", () => {
    const t = gradientStep({ w: 0.5, b: -0.2, x: 1.5, y: 2, lr: 0.05 });
    expect(t.dL_dw).toBeCloseTo(t.numeric.dw, 6);
    expect(t.dL_db).toBeCloseTo(t.numeric.db, 6);
    expect(t.dL_dw).toBeCloseTo(2 * (0.5 * 1.5 - 0.2 - 2) * 1.5, 12);
    expect(t.next.loss).toBeLessThan(t.loss);
  });
});

describe("注意力", () => {
  const X = [
    [1, 0],
    [0, 1],
    [1, 1],
    [0.5, -1],
  ];
  const I = [
    [1, 0],
    [0, 1],
  ];
  it("被遮罩位置权重严格为 0，每行和为 1", () => {
    const t = attention(X, { WQ: I, WK: I, WV: I });
    t.weights.forEach((row, i) => {
      row.forEach((w, j) => {
        if (j > i) expect(w).toBe(0);
      });
      expect(row.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
    });
    expect(t.weights[0]).toEqual([1, 0, 0, 0]);
  });
  it("修改未来 token 不影响之前位置的输出", () => {
    const a = attention(X, { WQ: I, WK: I, WV: I }).output;
    const X2 = X.map((r) => r.slice());
    X2[3] = [9, -7];
    const b = attention(X2, { WQ: I, WK: I, WV: I }).output;
    expect(changedRows(a, b)).toEqual([false, false, false, true]);
  });
  it("非因果时未来 token 会影响所有位置", () => {
    const a = attentionFromQKV(X, X, X, false).output;
    const X2 = X.map((r) => r.slice());
    X2[3] = [9, -7];
    const b = attentionFromQKV(X2, X2, X2, false).output;
    expect(changedRows(a, b).every(Boolean)).toBe(true);
  });
  it("多头：h = 1 时等于单头；d 不整除时报错", () => {
    const one = multiHead(X, X, X, 1);
    expect(one.output).toEqual(attentionFromQKV(X, X, X).output);
    expect(() => multiHead(X, X, X, 3)).toThrowError(/整除/);
  });
  it("RoPE 保持范数，位置 0 不变，点积只依赖相对位置", () => {
    const x = [[0.3, -1.2, 0.7, 2.0]];
    const r = rope([x[0]!, x[0]!, x[0]!]);
    expect(r[0]).toEqual(x[0]);
    const norm = (v: number[]) => Math.hypot(...v);
    expect(norm(r[2]!)).toBeCloseTo(norm(x[0]!), 12);
    const q = [1, 0.5, -0.3, 0.8];
    const k = [0.2, -0.7, 1.1, 0.4];
    const dot = (a: number[], b: number[]) => a.reduce((s, v, i) => s + v * b[i]!, 0);
    const d1 = dot(rope([q], 10000, 5)[0]!, rope([k], 10000, 3)[0]!);
    const d2 = dot(rope([q], 10000, 12)[0]!, rope([k], 10000, 10)[0]!);
    expect(d1).toBeCloseTo(d2, 10);
  });
});

describe("MoE 路由", () => {
  const logits = [
    [2.0, 1.0, 0.1, -1.0],
    [0.0, 0.5, 3.0, 0.2],
    [1.2, 1.1, -0.5, 0.0],
  ];
  it("Top-2 + 归一化权重和为 1", () => {
    const r = route(logits, 2);
    r.tokens.forEach((t) => expect(t.weights.reduce((a, b) => a + b)).toBeCloseTo(1, 12));
    expect(r.tokens[0]!.experts).toEqual([0, 1]);
    expect(r.tokens[1]!.experts).toEqual([2, 1]);
  });
  it("负载份额 f 按 N·k 归一化，L_balance 在均匀路由时为 1", () => {
    const r = route(logits, 2);
    expect(r.f.reduce((a, b) => a + b)).toBeCloseTo(1, 12);
    expect(r.counts.reduce((a, b) => a + b)).toBe(3 * 2);
    const uniform = route(
      [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
      ],
      4,
    );
    expect(uniform.balanceLoss).toBeCloseTo(1, 12);
  });
  it("k > E、k = 0、行长度不一致时报错", () => {
    expect(() => route(logits, 5)).toThrowError(RoutingError);
    expect(() => route(logits, 0)).toThrowError(/正整数/);
    expect(() => route([[1, 2], [1]], 1)).toThrowError(/E = 2/);
  });
  it("Top-1 重新归一化：权重恒为 1 并给出警告；raw 模式保留原始概率", () => {
    const renorm = route(logits, 1, "renorm");
    renorm.tokens.forEach((t) => expect(t.weights).toEqual([1]));
    expect(renorm.warnings.join("")).toMatch(/梯度/);
    const raw = route(logits, 1, "raw");
    raw.tokens.forEach((t) => expect(t.weights[0]).toBeCloseTo(t.probs[t.experts[0]!]!, 12));
  });
  it("稀疏分发与全专家参考实现数值相同，但只调用 N·k 次专家", () => {
    const r = route(logits, 2);
    const expert = (e: number, t: number) => [Math.sin(e + t), (e + 1) * 0.5 - t];
    const sparse = combine(r, expert);
    const dense = combineDenseReference(r, expert);
    expect(sparse.calls).toBe(6);
    sparse.output.forEach((row, t) => row.forEach((v, j) => expect(v).toBeCloseTo(dense[t]![j]!, 12)));
  });
  it("Top-K 平局时编号小者优先", () => {
    expect(topK([0.3, 0.3, 0.4], 2)).toEqual([2, 0]);
  });
});

describe("SwiGLU / RMSNorm", () => {
  it("RMSNorm 输出的均方根约为 1", () => {
    const y = rmsnorm([3, -4, 12]);
    const rms = Math.sqrt(y.reduce((a, v) => a + v * v, 0) / 3);
    expect(rms).toBeCloseTo(1, 5);
  });
  it("SwiGLU 形状 (N, d) → (N, d)", () => {
    const h = [[1, -1]];
    const y = swiglu(h, {
      gate: [
        [1, 0],
        [0, 1],
        [1, 1],
      ],
      up: [
        [1, 1],
        [1, 0],
        [0, 1],
      ],
      down: [
        [1, 0, 0],
        [0, 1, 1],
      ],
    });
    expect(y.length).toBe(1);
    expect(y[0]!.length).toBe(2);
  });
});

describe("Loop 与门控", () => {
  const core = {
    W: [
      [0.9, -0.6],
      [0.7, 0.8],
    ] as [[number, number], [number, number]],
    c: [0.1, -0.2] as [number, number],
  };
  it("β ≡ 0 时状态不变；β ≡ 1 时等于直接迭代核心", () => {
    const zero = runLoop(core, [0.5, -0.4], 4, { kind: "fixed", beta: 0 });
    expect(zero.at(-1)!.next).toEqual([0.5, -0.4]);
    const one = runLoop(core, [0.5, -0.4], 3, { kind: "fixed", beta: 1 });
    one.forEach((s) => s.next.forEach((v, i) => expect(v).toBeCloseTo(s.candidate[i]!, 14)));
  });
  it("可训练门控需要每轮一组参数", () => {
    expect(() => runLoop(core, [0, 0], 3, { kind: "learned", perRound: [{ w: [1, 1], b: 0 }] })).toThrowError(/每轮一组/);
  });
  it("共享参数数与 T 无关，门控参数随 T 线性增长", () => {
    expect(countLoopParams(2, "learned").shared).toBe(countLoopParams(8, "learned").shared);
    expect(countLoopParams(8, "learned").gates).toBe(24);
    expect(countLoopParams(4, "fixed").unsharedTotal).toBe(24);
  });
  it("d(w³x)/dw = 3w²x，且等于三次使用的梯度贡献之和", () => {
    const s = scalarChain(1.3, 0.7);
    expect(s.grad).toBeCloseTo(3 * 1.3 ** 2 * 0.7, 12);
    expect(s.contributions.reduce((a, b) => a + b)).toBeCloseTo(s.grad, 12);
    expect(s.numericGrad).toBeCloseTo(s.grad, 6);
  });
});

describe("参数与预算", () => {
  it("默认参考配置总参数为 8,396,034，L_eff = 6", () => {
    const p = countParams(REFERENCE_CONFIG);
    expect(p.total).toBe(REFERENCE_TOTAL);
    expect(p.block).toBe(4 * 256 ** 2 + 3 * 4 * 256 * 512 + 256 * 4 + 2 * 256);
    expect(p.effectiveDepth).toBe(6);
    expect(p.gates).toBe(2 * (2 * 256 + 1));
  });
  it("共享参数不随 T 重复计数，但执行量随 T 增长", () => {
    const a = countParams({ ...REFERENCE_CONFIG, T: 2 });
    const b = countParams({ ...REFERENCE_CONFIG, T: 4 });
    expect(b.blocks).toBe(a.blocks);
    expect(b.total - a.total).toBe(2 * (2 * 256 + 1));
    expect(b.executedPerToken).toBeGreaterThan(a.executedPerToken);
    expect(b.unsharedTotal - a.unsharedTotal).toBe(4 * a.block);
  });
  it("固定门控没有门控参数；不共享 LM Head 时多 Vd", () => {
    expect(countParams({ ...REFERENCE_CONFIG, gate: "fixed" }).gates).toBe(0);
    expect(countParams({ ...REFERENCE_CONFIG, tieEmbeddings: false }).total - REFERENCE_TOTAL).toBe(4096 * 256);
  });
  it("非法配置给出错误", () => {
    const issues = validateConfig({ ...REFERENCE_CONFIG, k: 5, heads: 3 });
    expect(issues.filter((i) => i.level === "error").map((i) => i.field)).toEqual(expect.arrayContaining(["k", "heads"]));
    expect(validateConfig(REFERENCE_CONFIG).filter((i) => i.level === "error")).toEqual([]);
  });
  it("训练 FLOPs ≈ 3 × 前向", () => {
    const b = estimateBudget(REFERENCE_CONFIG);
    expect(b.trainFlopsPerToken).toBe(3 * b.forwardFlopsPerToken);
    expect(b.weightBytesFp32).toBe(REFERENCE_TOTAL * 4);
  });
});

describe("formatNumber", () => {
  it("小数不会被格式化成 0，负号用 U+2212", async () => {
    const { formatNumber } = await import("../src/index.ts");
    expect(formatNumber(0.001, 2)).toBe("1.0e−3");
    expect(formatNumber(-0.354, 3)).toBe("−0.354");
    expect(formatNumber(0)).toBe("0");
    expect(formatNumber(Number.NaN)).toBe("NaN");
  });
});

describe("runLinearLoop：标量线性核心的门控循环", () => {
  it("每轮的放大倍数是 1 + β(a − 1)；β = 0 保持 S₀，β = 1 退化为直接迭代", () => {
    const s = runLinearLoop(2, 1, 3, 0.5);
    expect(s).toHaveLength(4);
    expect(s[3]).toBeCloseTo(1.5 ** 3, 12);
    expect(runLinearLoop(2, 1, 4, 0)).toEqual([1, 1, 1, 1, 1]);
    expect(runLinearLoop(3, 2, 3, 1)).toEqual([2, 6, 18, 54]);
    for (const [a, s0, T, b] of [
      [0.5, 4, 4, 0.25],
      [3, 2, 2, 0.75],
    ] as const) {
      expect(runLinearLoop(a, s0, T, b).at(-1)).toBeCloseTo(s0 * (1 + b * (a - 1)) ** T, 12);
    }
    expect(() => runLinearLoop(2, 1, 2, 1.5)).toThrow(RangeError);
  });
});

describe("broadcastAlign：任意维数的广播", () => {
  it("(N, 1) 与 (N,)：右对齐后是 (N, 1) 与 (1, N)，结果 (N, N)", () => {
    const r = broadcastAlign([4, 1], [4]);
    expect(r.shape).toEqual([4, 4]);
    expect(r.axes.map((x) => x.rule)).toEqual(["pad-b", "stretch-a"]);
    expect(numel(r.shape!)).toBe(16);
  });
  it("与二维版本 broadcastShape 一致", () => {
    for (const [a, b] of [
      [
        [3, 1],
        [1, 4],
      ],
      [
        [2, 5],
        [2, 5],
      ],
      [
        [1, 1],
        [6, 2],
      ],
    ] as const) {
      expect(broadcastAlign(a, b).shape).toEqual([...broadcastShape(a, b)]);
    }
  });
  it("三维与缺维：(2, 5, 1) + (5, 4) → (2, 5, 4)", () => {
    expect(broadcastAlign([2, 5, 1], [5, 4]).shape).toEqual([2, 5, 4]);
    expect(broadcastAlign([5, 4], [2, 5, 1]).axes[0]!.rule).toBe("pad-a");
  });
  it("不能广播时给出从右数的维号，结果为 null", () => {
    const r = broadcastAlign([4, 1], [3, 1]);
    expect(r.shape).toBeNull();
    expect(r.axes[0]!.rule).toBe("mismatch");
    expect(r.error).toContain("从右数第 2 维");
    expect(r.error).toContain("(4, 1)");
    expect(() => broadcastAlign([0, 2], [2])).toThrow(ShapeError);
  });
  it("formatDims 按 PyTorch 写法", () => {
    expect(formatDims([4])).toBe("(4,)");
    expect(formatDims([2, 3])).toBe("(2, 3)");
    expect(numel([])).toBe(1);
  });
});

describe("gradAfterBackwards：.grad 的累加", () => {
  it("不清零时第 i 次之后是 i·g；每次清零时恒为 g", () => {
    const input = { w: 2, b: 0, x: 3, y: 4 };
    const g = 2 * (2 * 3 - 4) * 3; // ∂(wx + b − y)²/∂w = 2e·x
    expect(gradAfterBackwards(input, 4, false)).toEqual([g, 2 * g, 3 * g, 4 * g]);
    expect(gradAfterBackwards(input, 3, true)).toEqual([g, g, g]);
    expect(() => gradAfterBackwards(input, 0, false)).toThrow(RangeError);
  });
});

describe("loopExpertUsage：共享核心 T 轮里用到的专家", () => {
  it("每轮相同时始终是 k 个；轮换时是 min(T·k, E) 个，且每轮恰好 k 个", () => {
    for (const E of [4, 6, 8]) {
      for (const k of [1, 2]) {
        for (let T = 1; T <= 5; T++) {
          const same = loopExpertUsage(E, k, T, "same");
          const rot = loopExpertUsage(E, k, T, "rotate");
          expect(same.distinct).toBe(k);
          expect(rot.distinct).toBe(Math.min(T * k, E));
          for (const r of [...same.rounds, ...rot.rounds]) expect(new Set(r).size).toBe(k);
        }
      }
    }
  });
  it("轮换的上界与参数计数里的 uniqueActiveUpperBound 一致（核心 1 层、无 Prelude / Coda）", () => {
    const c = { ...REFERENCE_CONFIG, prelude: 0, coda: 0, core: 1, T: 3, E: 8, k: 2 };
    const p = countParams(c);
    const { d, f } = c;
    const distinct = loopExpertUsage(c.E, c.k, c.T, "rotate").distinct;
    const fixed = p.embedding + p.lmHead + p.attentionPerBlock + p.normPerBlock + p.routerPerBlock + p.gates + p.finalNorm;
    expect(p.uniqueActiveUpperBound).toBe(fixed + 3 * distinct * d * f);
    expect(() => loopExpertUsage(4, 2, 0, "same")).toThrow(RoutingError);
  });
});

describe("多种子统计", () => {
  it("样本标准差除以 S − 1；标准误是 σ/√S", () => {
    const { m, s } = meanStd([0.18, 0.22, 0.2]);
    expect(m).toBeCloseTo(0.2, 12);
    expect(s).toBeCloseTo(0.02, 12);
    expect(meanStd([3]).s).toBe(0);
    expect(standardError(0.08, 4)).toBeCloseTo(0.04, 12);
    expect(standardError(0.08, 16)).toBeCloseTo(0.02, 12);
    expect(() => meanStd([])).toThrow(RangeError);
    expect(() => standardError(0.1, 0)).toThrow(RangeError);
  });
});
