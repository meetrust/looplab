/**
 * 题库（每课 8 题）与关卡测验的单元测试。
 * 可换数字的题：每个生成器跑 200 个种子，从题面里读出这组数字，用测试里独立写的公式复算答案，
 * 再检查标准答案判为正确、每个陷阱值都命中它自己的误区标签、陷阱与答案不重合（门槛 2）。
 */
import { broadcastAlign, gradAfterBackwards, loopExpertUsage, numel, runLinearLoop, standardError } from "@looplab/core";
import { describe, expect, it } from "vitest";
import { LESSONS } from "../lessons";
import { MISCONCEPTIONS } from "../misconceptions";
import { byLevel, checkpointItems, itemSeed, LEVEL_COUNT, maxPoints, misconceptionsOf, scoreCheckpoint } from "./checkpoint";
import { causalChangedRows, moeBalance } from "./experiments";
import { gradeItem, initialOrder, optionOrder } from "./grade";
import { itemById, LESSON_BANK, LESSON_ITEMS } from "./index";
import type { Answer, EstimateItem, Item, NumericItem, PeeItem, ShapeItem } from "./types";

const SEEDS = Array.from({ length: 200 }, (_, i) => (i === 0 ? 0 : 1_000 + i * 7_919));
const tags = new Set(Object.keys(MISCONCEPTIONS));

// ---------- 从题面读数字 ----------
const num = (s: string) => Number(s.replace(/,/g, ""));
function grab(q: string, re: RegExp): number[] {
  const m = q.match(re);
  if (!m) throw new Error(`题面里找不到 ${re}：${q}`);
  return m.slice(1).map(num);
}
const tuples = (q: string) => [...q.matchAll(/\((\d+(?:, \d+)*),?\)/g)].map((m) => m[1]!.split(", ").map(Number));
const list = (q: string, re: RegExp) => grab(q, re).length && q.match(re)![1]!.split(", ").map(Number);

/** 测试里独立实现的 Softmax（不调用引擎） */
function softmaxRef(z: number[], tau = 1) {
  const m = Math.max(...z.map((v) => v / tau));
  const e = z.map((v) => Math.exp(v / tau - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / s);
}

type Expect = { fields?: number[]; shape?: number[]; value?: number };

/** 每个可换数字的题：题面 → 独立公式算出的答案 */
const FORMULAS: Record<string, (q: string) => Expect> = {
  "p0-broadcast": (q) => {
    const [[B, N], [, d]] = tuples(q) as [number[], number[]];
    return { shape: [B!, N!, d!] };
  },
  "p0-chain": (q) => {
    const m = q.match(/\((\d+)x ([+-]) (\d+)\)\^\{(\d+)\}\$。求 \$f'\((\d+)\)/)!;
    const [a, b, n, x] = [Number(m[1]), (m[2] === "-" ? -1 : 1) * Number(m[3]), Number(m[4]), Number(m[5])];
    return { fields: [n * a * (a * x + b) ** (n - 1)] };
  },
  "p0-central": (q) => {
    const [h] = grab(q, /h = ([\d.]+)/);
    const [x] = grab(q, /在 \$x = (\d+)\$/);
    return { fields: [3 * x! * x! + h! * h!, h! * h!] };
  },
  "p0-flops": (q) => {
    const [[B, N, d]] = tuples(q) as [number[]];
    const [, f] = grab(q, /nn\.Linear\((\d+), (\d+)\)/);
    return { value: 2 * B! * N! * d! * f! };
  },
  "d1-bias-shape": (q) => ({ shape: [tuples(q)[1]![0]!] }),
  "d1-linreg-grad": (q) => {
    const [w, x, b, y] = grab(q, /\$w = (-?\d+)\$、\$x = (-?\d+)\$、\$b = (-?\d+)\$、\$y = (-?\d+)\$/) as [number, number, number, number];
    const e = w * x + b - y;
    return { fields: [2 * e * x, 2 * e] };
  },
  "d1-lr-diverge": (q) => {
    const [x, eta] = grab(q, /\$x = ([\d.]+)\$、\$\\eta = ([\d.]+)\$/) as [number, number];
    return { fields: [1 - 2 * eta * (x * x + 1), 1 / (x * x + 1)] };
  },
  "d1-mlp-params": (q) => {
    const [D, H, O] = grab(q, /输入 (\d+) 维、隐藏层 (\d+)、输出 (\d+)/) as [number, number, number];
    const P = D * H + H + H * O + O;
    return { fields: [P, P] };
  },
  "d2-logits-shape": (q) => {
    const [[V], [B, N]] = tuples(q) as [number[], number[]];
    return { shape: [B!, N!, V!] };
  },
  "d2-ce-ppl": (q) => {
    const [p] = grab(q, /概率是 ([\d.]+)/);
    const [L] = grab(q, /平均损失是 ([\d.]+)/);
    return { fields: [-Math.log(p!), Math.exp(L!)] };
  },
  "d2-ppl-word": (q) => {
    const [L] = grab(q, /损失是 ([\d.]+) nats/);
    const [c] = grab(q, /有 (\d+) 个字符/);
    return { fields: [Math.exp(L! * c!)] };
  },
  "d3-shape-scores": (q) => {
    const [B, N, , h] = grab(q, /\(B, N, d\) = \((\d+), (\d+), (\d+)\)\$，使用 \$h = (\d+)\$/) as [number, number, number, number];
    return { shape: [B, h, N, N] };
  },
  "d3-scale": (q) => {
    const [dk] = grab(q, /d_k = (\d+)\$ 个分量/);
    return { fields: [Math.sqrt(dk!), 1 / dk!] };
  },
  "d3-attn-mem": (q) => {
    const [B, h, N] = grab(q, /batch = (\d+)、(\d+) 个头、序列长度 \$N = ([\d,]+)\$/) as [number, number, number];
    return { value: B * h * N * N * 2 };
  },
  "d4-probs-shape": (q) => {
    const [[M], [E]] = tuples(q) as [number[], number[]];
    return { shape: [M!, E!] };
  },
  "d4-moe-params": (q) => {
    const [d, E, f, k] = grab(q, /\$d = (\d+)\$、\$E = (\d+)\$ 个 SwiGLU 专家、中间维度 \$f = (\d+)\$、Top-(\d+)/) as number[];
    return { fields: [3 * E! * d! * f! + d! * E!, 3 * k! * d! * f! + d! * E!] };
  },
  "d4-renorm": (q) => {
    const z = list(q, /logits 是 \$\[([^\]]+)\]\$/) as number[];
    const p = softmaxRef(z).sort((a, b) => b - a);
    return { fields: [p[0]! / (p[0]! + p[1]!), p[1]! / (p[0]! + p[1]!)] };
  },
  "d4-grow-e": (q) => {
    const [d, f] = grab(q, /\$d = (\d+)\$、\$f = (\d+)\$/) as [number, number];
    const [E1, E2] = grab(q, /从 \$E = (\d+)\$ 增加到 \$E = (\d+)\$/) as [number, number];
    return { fields: [(E2 - E1) * (3 * d * f + d), 2 * d * (E2 - E1)] };
  },
  "d5-beta-shape": (q) => {
    const [[B, N]] = tuples(q) as [number[]];
    return { shape: [B!, N!, 1] };
  },
  "d5-gate-step": (q) => {
    const [s] = grab(q, /\$S_r = (-?\d+)\$/);
    const [c] = grab(q, /\\hat S_\{r\+1\} = (-?\d+)\$/);
    const [b] = grab(q, /\\beta = ([\d.]+)\$/);
    return { fields: [(1 - b!) * s! + b! * c!] };
  },
  "d5-shared-grad": (q) => {
    const [w, x, T] = grab(q, /\$w = (-?\d+)\$、\$x = (\d+)\$、\$T = (\d+)\$/) as [number, number, number];
    return { fields: [T * w ** (T - 1) * x] };
  },
  "d5-kv-cache": (q) => {
    const [T] = grab(q, /\$T = (\d+)\$。/);
    const [N] = grab(q, /为 ([\d,]+) 个位置缓存 K 与 V/);
    return { value: 2 * 256 * (1 + 2 * T! + 1) * 2 * N! };
  },
  "d6-ce-flatten": (q) => {
    const [[B, N, V]] = tuples(q) as [number[]];
    return { shape: [B! * N!, V!] };
  },
  "d6-block-params": (q) => {
    const [d, E, f] = grab(q, /\$d = (\d+)\$、\$E = (\d+)\$ 个 SwiGLU 专家、中间维度 \$f = (\d+)\$/) as [number, number, number];
    return { fields: [4 * d * d + 3 * E * d * f + d * E + 2 * d] };
  },
  "d6-transfer": (q) => {
    const [pre, core, coda, T] = grab(q, /Prelude (\d+)、Core (\d+)、Coda (\d+)、T = (\d+)/) as [number, number, number, number];
    const [d, E, f, V] = [256, 4, 512, 4096];
    const block = 4 * d * d + 2 * d + 3 * E * d * f + d * E;
    return { fields: [V * d + (pre + core + coda) * block + T * (2 * d + 1) + d, pre + core * T + coda] };
  },
  "d7-match-error": (q) => {
    const [ref] = grab(q, /总参数 ([\d,]+)）/);
    const [x] = grab(q, /总参数是 ([\d,]+)。/);
    return { fields: [((x! - ref!) / ref!) * 100] };
  },
  "d7-mean-std": (q) => {
    const v = q
      .match(/分别是 ([\d.、]+)。/)![1]!
      .split("、")
      .map(Number);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    const sd = Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
    return { fields: [mean, sd] };
  },
  "d7-flops": (q) => {
    const [T] = grab(q, /用 (\d+) 轮 learned 门控/) as [number];
    const [N] = grab(q, /本次输入长度 \$N = ([\d,]+)\$/) as [number];
    const [d, E, k, f, V] = grab(q, /\$d = (\d+)\$、\$E = (\d+)\$、\$k = (\d+)\$、\$f = (\d+)\$、\$V = (\d+)\$/) as [
      number,
      number,
      number,
      number,
      number,
    ];
    const blocks = 1 + 2 * T + 1;
    const perBlockMacs = 4 * N * d * d + 2 * N * N * d + N * d * E + N * k * 3 * d * f;
    const gateMacs = T * N * d;
    const headMacs = N * d * V;
    return { value: (2 * (blocks * perBlockMacs + gateMacs + headMacs)) / N };
  },
};

/** 预测–实验–解释：题面 → 预测值（独立计算）与实验目标 */
const PEE_FORMULAS: Record<string, (q: string) => number> = {
  "d4-balance-pee": (q) => {
    const [E, N] = grab(q, /E = (\d+) 个专家、Top-1 路由、N = (\d+) 个 token/) as [number, number];
    const [p] = grab(q, /选中的专家 ([\d.]+) 的概率/);
    // 全部路由到专家 1：f₁ = 1、p̄₁ = p，其余 f = 0
    expect(N % E).toBe(0);
    return Number((E * p!).toFixed(2));
  },
  "d5-gate-pee": (q) => {
    const [a] = grab(q, /R\(s\) = ([\d.]+)s\$/);
    const [s0] = grab(q, /S_0 = ([\d.]+)\$/);
    const [b] = grab(q, /\\beta = ([\d.]+)\$，共/);
    const [T] = grab(q, /\$T = (\d+)\$ 轮/);
    return Number((s0! * (1 + b! * (a! - 1)) ** T!).toFixed(2));
  },
  "d2-temp-pee": (q) => {
    const z = list(q, /logits 为 \$\[([^\]]+)\]\$/) as number[];
    const [tau] = grab(q, /预测 \$\\tau = ([\d.]+)\$/);
    return Number(Math.max(...softmaxRef(z, tau)).toFixed(2));
  },
  "d3-causal-pee": (q) => {
    const [n] = grab(q, /长度为 (\d+) 的序列/);
    const [j] = grab(q, /只修改第 (\d+) 个 token/);
    return n! - j! + 1;
  },
  "p0-broadcast-pee": (q) => {
    // (N, 1) − (N,)：右对齐后两边互相扩展成 (N, N)
    const [N] = grab(q, /形状是 \((\d+), 1\)/);
    expect(q).toContain(`(${N},)`);
    return N! * N!;
  },
  "d1-accum-pee": (q) => {
    const [w, b, x, y] = grab(q, /\$w = (\d+)\$、\$b = (\d+)\$、\$x = (\d+)\$、\$y = (\d+)\$/) as [number, number, number, number];
    const [k] = grab(q, /连续 (\d+) 步之后/);
    // 参数不变，每次梯度相同，不清零就累加 k 次
    return k! * 2 * (w * x + b - y) * x;
  },
  "d6-experts-pee": (q) => {
    const [E, k, T] = grab(q, /E = (\d+) 个专家、Top-(\d+) 路由，核心循环 T = (\d+) 轮/) as [number, number, number];
    return Math.min(T * k, E);
  },
  "d7-seeds-pee": (q) => {
    const [S1] = grab(q, /用 (\d+) 个种子时/);
    const [k] = grab(q, /降到原来的 1\/(\d+)/);
    return S1! * k! * k!;
  },
};

const fmtAnswer = (v: number) => String(v);

describe("每课 8 题", () => {
  it("8 课都有题库，每一级的题数不少于关卡配比；关卡每次抽 8 题（L1 ×2、L2 ×3、L3 ×2、L4 ×1），满分 18", () => {
    expect(Object.keys(LESSON_BANK).sort()).toEqual(LESSONS.map((l) => l.id).sort());
    expect(LESSON_ITEMS).toHaveLength(70);
    for (const [lesson, items] of Object.entries(LESSON_BANK)) {
      for (const it of items) expect(it.lesson, it.id).toBe(lesson);
      for (const l of [1, 2, 3, 4] as const)
        expect(items.filter((it) => it.level === l).length, `${lesson} L${l}`).toBeGreaterThanOrEqual(LEVEL_COUNT[l]);
      const seen = new Set<string>();
      for (const seed of SEEDS) {
        const set = checkpointItems(lesson, seed);
        expect(set).toHaveLength(8);
        const count = (l: number) => set.filter((it) => it.level === l).length;
        expect([count(1), count(2), count(3), count(4)], lesson).toEqual([2, 3, 2, 1]);
        expect(maxPoints(set)).toBe(18);
        expect(checkpointItems(lesson, seed)).toEqual(set);
        for (const it of set) seen.add(it.id);
      }
      // 题库里每道题都有机会被抽到
      expect(seen.size, lesson).toBe(items.length);
    }
  });
  it("每个可换数字的题都有独立公式；8 种题型都出现", () => {
    const parametric = LESSON_ITEMS.filter((it) => it.kind === "numeric" || it.kind === "shape" || it.kind === "estimate");
    expect(parametric.map((it) => it.id).sort()).toEqual(Object.keys(FORMULAS).sort());
    expect(
      LESSON_ITEMS.filter((it) => it.kind === "pee")
        .map((it) => it.id)
        .sort(),
    ).toEqual(Object.keys(PEE_FORMULAS).sort());
    expect(new Set(LESSON_ITEMS.map((it) => it.kind))).toEqual(
      new Set(["choice", "numeric", "shape", "bug", "order", "estimate", "steps", "pee"]),
    );
  });
  it("单选题的选项可以打乱：不出现“以上”之类依赖位置的说法；打乱是一个排列", () => {
    for (const it of LESSON_ITEMS) {
      if (it.kind !== "choice") continue;
      for (const o of it.options) expect(o.text, it.id).not.toMatch(/以上|以下|上面|下面/);
      for (const seed of SEEDS.slice(0, 20)) expect([...optionOrder(it, seed)].sort()).toEqual(it.options.map((_, i) => i));
      expect(optionOrder(it, 0)).toEqual(it.options.map((_, i) => i));
    }
  });
  it("排序题：卡片 id 唯一，陷阱引用的卡片存在；200 个种子的初始顺序都是排列且不等于答案", () => {
    for (const it of LESSON_ITEMS) {
      if (it.kind !== "order") continue;
      const ids = it.cards.map((c) => c.id);
      expect(ids.length).toBeGreaterThanOrEqual(4);
      expect(new Set(ids).size).toBe(ids.length);
      for (const t of it.traps) {
        expect(ids).toContain(t.first);
        expect(ids).toContain(t.second);
        expect(ids.indexOf(t.first)).toBeGreaterThan(ids.indexOf(t.second));
        expect(tags.has(t.tag)).toBe(true);
      }
      for (const seed of SEEDS) {
        const o = initialOrder(it, seed);
        expect([...o].sort()).toEqual([...ids].sort());
        expect(o).not.toEqual(ids);
      }
    }
  });
  it("分步推导：每步 3 个候选，正确候选没有错因，其余都有误区标签", () => {
    for (const it of LESSON_ITEMS) {
      if (it.kind !== "steps") continue;
      for (const st of it.steps) {
        expect(st.options).toHaveLength(3);
        st.options.forEach((o, i) => (i === st.correct ? expect(o.wrong).toBeUndefined() : expect(tags.has(o.wrong!.tag)).toBe(true)));
      }
    }
  });
});

describe("可换数字的题：200 个种子按独立公式核对（门槛 2）", () => {
  const items = LESSON_ITEMS.filter((it) => FORMULAS[it.id]) as (NumericItem | ShapeItem | EstimateItem)[];
  it.each(items.map((it) => [it.id, it] as const))("%s", (_id, it) => {
    const canonical = it.variant(0).question;
    for (const seed of SEEDS) {
      const v = it.variant(seed);
      expect(JSON.stringify(it.variant(seed))).toBe(JSON.stringify(v));
      if (seed !== 0) expect(v.question, `seed ${seed}`).not.toBe(canonical);
      const want = FORMULAS[it.id]!(v.question.replace(/\{,\}/g, ","));
      if (it.kind === "numeric") {
        const nv = v as ReturnType<NumericItem["variant"]>;
        nv.fields.forEach((f, i) => {
          const w = want.fields![i]!;
          expect(Math.abs(f.answer - w), `${it.id} seed ${seed} ${f.id}`).toBeLessThanOrEqual(1e-9 * Math.max(1, Math.abs(w)));
          if (f.integer) expect(Number.isInteger(f.answer)).toBe(true);
        });
        const right: Answer = { kind: "numeric", values: nv.fields.map((f) => fmtAnswer(f.answer)) };
        expect(gradeItem(it, seed, right).correct, `${it.id} seed ${seed}`).toBe(true);
        for (const t of nv.traps) {
          const f = nv.fields.find((x) => x.id === t.field)!;
          const tol = f.integer ? 0 : Math.max((f.rel ?? 1e-3) * Math.abs(f.answer), f.abs ?? 0);
          expect(Math.abs(t.value - f.answer), `${it.id} seed ${seed} 陷阱 ${t.value}`).toBeGreaterThan(tol);
          const values = nv.fields.map((x) => (x.id === t.field ? fmtAnswer(t.value) : fmtAnswer(x.answer)));
          const g = gradeItem(it, seed, { kind: "numeric", values });
          expect(g.correct).toBe(false);
          expect(
            g.wrongs.map((w) => w.tag),
            `${it.id} seed ${seed}`,
          ).toContain(t.tag);
        }
      } else if (it.kind === "shape") {
        const sv = v as ReturnType<ShapeItem["variant"]>;
        expect(sv.answer).toEqual(want.shape);
        expect(gradeItem(it, seed, { kind: "shape", value: `(${sv.answer.join(", ")})` }).correct).toBe(true);
        for (const t of sv.traps) {
          expect(t.shape).not.toEqual(sv.answer);
          const g = gradeItem(it, seed, { kind: "shape", value: `(${t.shape.join(", ")})` });
          expect(g.correct).toBe(false);
          expect(g.wrongs[0]?.tag).toBe(t.tag);
        }
      } else {
        const ev = v as ReturnType<EstimateItem["variant"]>;
        expect(Math.abs(ev.answer - want.value!) / want.value!).toBeLessThan(1e-12);
        expect(gradeItem(it, seed, { kind: "estimate", value: ev.answer.toExponential(2) }).credit).toBe(1);
        expect(gradeItem(it, seed, { kind: "estimate", value: String(ev.answer * 5) }).credit).toBe(0.5);
        expect(gradeItem(it, seed, { kind: "estimate", value: String(ev.answer / 20) }).credit).toBe(0);
      }
    }
  });

  it.each(LESSON_ITEMS.filter((it) => it.kind === "pee").map((it) => [it.id, it as PeeItem] as const))(
    "%s：预测值、实验目标与陷阱",
    (_id, it) => {
      for (const seed of SEEDS) {
        const v = it.variant(seed);
        expect(v.predict.answer).toBe(PEE_FORMULAS[it.id]!(v.question));
        const e = v.experiment;
        if (e.kind === "softmax-temp") {
          expect(e.taus).toContain(e.target);
          expect(Number(Math.max(...softmaxRef(e.logits, e.target)).toFixed(2))).toBe(v.predict.answer);
        } else if (e.kind === "causal-change") {
          expect(e.target).toBeGreaterThanOrEqual(1);
          expect(e.target).toBeLessThanOrEqual(e.n);
          expect(causalChangedRows(e.n, e.target, true).filter(Boolean).length).toBe(v.predict.answer);
        } else if (e.kind === "moe-balance") {
          // 实验里引擎算出的损失：目标状态等于预测答案，均匀状态等于 1
          expect(e.skews).toContain(e.target);
          expect(e.skews[0]).toBe(e.N / e.E);
          expect(Number(moeBalance(e.N, e.E, e.pTop, e.target).balanceLoss.toFixed(2))).toBe(v.predict.answer);
          expect(moeBalance(e.N, e.E, e.pTop, e.N / e.E).balanceLoss).toBeCloseTo(1, 12);
        } else if (e.kind === "loop-gate") {
          expect(e.betas).toContain(e.target.beta);
          expect(e.Ts).toContain(e.target.T);
          expect(Number(runLinearLoop(e.a, e.s0, e.target.T, e.target.beta).at(-1)!.toFixed(2))).toBe(v.predict.answer);
        } else if (e.kind === "broadcast") {
          // 目标形状的广播结果就是答案；起始的“正确写法” (N, 1) 只有 N 个元素；选项里有一个不能广播
          expect(numel(broadcastAlign(e.a, e.shapes[e.target]!).shape!)).toBe(v.predict.answer);
          expect(e.target).not.toBe(0);
          expect(numel(broadcastAlign(e.a, e.shapes[0]!).shape!)).toBe(e.a[0]);
          expect(e.shapes.some((sh) => broadcastAlign(e.a, sh).shape === null)).toBe(true);
        } else if (e.kind === "grad-accum") {
          expect(e.Ns).toContain(e.target.calls);
          expect(e.target.zeroGrad).toBe(false);
          const input = { w: e.w, b: e.b, x: e.x, y: e.y };
          expect(gradAfterBackwards(input, e.target.calls, false).at(-1)).toBe(v.predict.answer);
          // 每次清零时只剩一次的梯度
          expect(gradAfterBackwards(input, e.target.calls, true).at(-1)! * e.target.calls).toBe(v.predict.answer);
        } else if (e.kind === "loop-experts") {
          expect(e.Ts).toContain(e.target.T);
          expect(e.target.routing).toBe("rotate");
          expect(loopExpertUsage(e.E, e.k, e.target.T, "rotate").distinct).toBe(v.predict.answer);
          expect(loopExpertUsage(e.E, e.k, e.target.T, "same").distinct).toBe(e.k);
          // T 调到最大时能看到上限 E（或接近它）
          expect(loopExpertUsage(e.E, e.k, Math.max(...e.Ts), "rotate").distinct).toBe(Math.min(Math.max(...e.Ts) * e.k, e.E));
        } else {
          expect(e.Ss).toContain(e.target);
          expect(e.target).toBe(v.predict.answer);
          const [S1] = grab(v.question, /用 (\d+) 个种子时/);
          const [k] = grab(v.question, /降到原来的 1\/(\d+)/);
          expect(e.Ss[0]).toBe(S1);
          expect(standardError(e.sigma, e.target) * k!).toBeCloseTo(standardError(e.sigma, S1!), 12);
        }
        v.explanations.forEach((o, i) => (i === v.correct ? expect(o.wrong).toBeUndefined() : expect(tags.has(o.wrong!.tag)).toBe(true)));
        for (const t of v.traps) {
          if (t.value === v.predict.answer) continue;
          expect(Math.abs(t.value - v.predict.answer)).toBeGreaterThan(v.predict.abs);
        }
        const right: Answer = { kind: "pee", predict: String(v.predict.answer), locked: true, reached: true, choice: v.correct };
        expect(gradeItem(it, seed, right)).toMatchObject({ correct: true, credit: 1 });
        expect(gradeItem(it, seed, { ...right, choice: (v.correct + 1) % v.explanations.length })).toMatchObject({
          correct: false,
          credit: 0.5,
        });
      }
      // 至少有一个陷阱与答案不同
      expect(it.variant(0).traps.some((t) => t.value !== it.variant(0).predict.answer)).toBe(true);
    },
  );
});

describe("负数答案与输入键盘", () => {
  // 手机的数字小键盘没有负号：可能出现负数答案的输入框必须标 signed，且整道题每个变式都一样
  it.each(LESSON_ITEMS.filter((it) => it.kind === "numeric" || it.kind === "pee").map((it) => [it.id, it] as const))(
    "%s：会出现负数的输入框都标了 signed，且不随变式变化",
    (_id, it) => {
      const fields = (seed: number) =>
        it.kind === "numeric"
          ? it.variant(seed).fields.map((f) => ({ id: f.id, answer: f.answer, signed: Boolean(f.signed) }))
          : [
              {
                id: "predict",
                answer: (it as PeeItem).variant(seed).predict.answer,
                signed: Boolean((it as PeeItem).variant(seed).predict.signed),
              },
            ];
      const base = new Map(fields(0).map((f) => [f.id, f.signed]));
      for (const seed of SEEDS) {
        for (const f of fields(seed)) {
          expect(f.signed, `${f.id} 的 signed 随变式变化`).toBe(base.get(f.id));
          if (f.answer < 0) expect(f.signed, `${f.id} 在种子 ${seed} 时为 ${f.answer}，需要 signed`).toBe(true);
        }
      }
    },
  );
});

describe("因果实验", () => {
  it("修改第 pos 个 token：打开掩码时第 pos 行及之后改变，关掉掩码时全部改变", () => {
    for (let n = 4; n <= 8; n++) {
      for (let pos = 1; pos <= n; pos++) {
        const on = causalChangedRows(n, pos, true);
        expect(on.map((c, i) => c === i >= pos - 1).every(Boolean), `${n} ${pos}`).toBe(true);
        expect(causalChangedRows(n, pos, false).every(Boolean)).toBe(true);
      }
    }
  });
});

describe("新题型的判分", () => {
  const byId = (id: string) => itemById(id) as Item;
  it("排序：完全一致才对；指出第一个放错的位置；命中陷阱给出误区", () => {
    const it = byId("p0-lse-order");
    const ids = ["max", "sub", "exp", "sum", "log", "add"];
    expect(gradeItem(it, 0, { kind: "order", order: ids }).correct).toBe(true);
    const v = gradeItem(it, 0, { kind: "order", order: ["max", "exp", "sub", "sum", "log", "add"] });
    expect(v).toMatchObject({ correct: false, firstWrong: 1, credit: 0 });
    expect(v.wrongs[0]!.tag).toBe("lse-overflow");
    expect(gradeItem(it, 0, { kind: "order", order: ["max", "sub"] }).ok).toBe(false);
  });
  it("估算：2 倍以内满分，10 倍以内半分，并说明偏大还是偏小", () => {
    const it = byId("p0-flops") as EstimateItem;
    const a = it.variant(0).answer;
    expect(a).toBe(2 * 8 * 512 * 256 * 1024);
    expect(gradeItem(it, 0, { kind: "estimate", value: "2e9" })).toMatchObject({ correct: true, credit: 1 });
    const half = gradeItem(it, 0, { kind: "estimate", value: "1e10" });
    expect(half).toMatchObject({ correct: false, credit: 0.5 });
    expect(half.notes[0]).toContain("偏大");
    expect(gradeItem(it, 0, { kind: "estimate", value: "-5" }).ok).toBe(false);
  });
  it("分步推导：按第一次就选对的步数计分，选错过的候选进入误区", () => {
    const it = byId("d2-ce-steps");
    expect(gradeItem(it, 0, { kind: "steps", picks: [1, 0, 2], tried: [[], [], []], done: 3 })).toMatchObject({ correct: true, credit: 1 });
    const v = gradeItem(it, 0, { kind: "steps", picks: [1, 0, 2], tried: [[0], [], [1]], done: 3 });
    expect(v.credit).toBeCloseTo(1 / 3);
    expect(v.wrongs.map((w) => w.tag)).toEqual(["logits-are-probs", "gradient-sign"]);
    expect(gradeItem(it, 0, { kind: "steps", picks: [1, 1, 2], tried: [[], [], []], done: 0 }).parts).toEqual([true, false, true]);
  });
  it("预测–实验–解释：预测按容差判分，命中陷阱给出误区；没到达实验目标不能交", () => {
    const it = byId("d2-temp-pee");
    const ok: Answer = { kind: "pee", predict: "0.98", locked: true, reached: true, choice: 0 };
    expect(gradeItem(it, 0, ok)).toMatchObject({ correct: true, credit: 1 });
    const v = gradeItem(it, 0, { ...ok, predict: "0.42" });
    expect(v).toMatchObject({ correct: false, credit: 0.5 });
    expect(v.wrongs[0]!.tag).toBe("temperature");
  });
});

describe("关卡测验", () => {
  /** 按题目生成标准答案（练习与关卡共用判分） */
  function rightAnswer(it: Item, seed: number): Answer {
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

  it("每题的种子由关卡种子派生，不为 0，同一关卡里互不相同", () => {
    for (const run of [1, 42, 2 ** 31 - 1]) {
      const s = Array.from({ length: 8 }, (_, i) => itemSeed(run, i));
      expect(s.every((v) => v > 0)).toBe(true);
      expect(new Set(s).size).toBe(8);
    }
  });

  it.each(LESSONS.map((l) => [l.id] as const))("%s：全对 18 分，全空 0 分，按难度级拆开后相加一致", (lesson) => {
    for (const runSeed of [7, 123_456]) {
      const items = checkpointItems(lesson, runSeed);
      const answers = Object.fromEntries(
        items.map((it, i) => [it.id, { answer: rightAnswer(it, itemSeed(runSeed, i)), confidence: "sure" as const }]),
      );
      const { run, review } = scoreCheckpoint(lesson, runSeed, answers, new Date("2026-11-29T00:00:00Z"));
      expect(run.points, lesson).toBe(18);
      expect(run.max).toBe(18);
      expect(Object.keys(review)).toHaveLength(8);
      const levels = byLevel(run);
      expect([1, 2, 3, 4].map((l) => levels[l as 1].max)).toEqual([2, 6, 6, 4]);
      expect(Object.values(levels).reduce((a, x) => a + x.points, 0)).toBe(18);
      expect(misconceptionsOf(run)).toEqual([]);
    }
    const empty = scoreCheckpoint(lesson, 7, {});
    expect(empty.run.points).toBe(0);
    expect(empty.run.results.every((r) => r.points === 0)).toBe(true);
  });

  it("部分得分与误区汇总：估算半分按分值折算，选错的单选记下误区", () => {
    const seed = 99;
    const items = checkpointItems("prep", seed);
    const answers = Object.fromEntries(
      items.map((it, i) => [it.id, { answer: rightAnswer(it, itemSeed(seed, i)), confidence: "sure" as const }]),
    );
    const flopsIndex = items.findIndex((it) => it.id === "p0-flops");
    const est = items[flopsIndex] as EstimateItem;
    answers["p0-flops"] = {
      answer: { kind: "estimate", value: String(est.variant(itemSeed(seed, flopsIndex)).answer * 5) },
      confidence: "sure",
    };
    answers["p0-p1"] = { answer: { kind: "choice", choice: 0 }, confidence: "sure" };
    const { run, review } = scoreCheckpoint("prep", seed, answers);
    expect(run.points).toBe(18 - 2 - 1);
    expect(misconceptionsOf(run)).toEqual([{ id: "matmul-shape", count: 1 }]);
    expect(review["p0-p1"]).toMatchObject({ box: 1, flagged: true });
  });
});
