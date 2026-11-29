/**
 * 跨语言核验：fixtures/*.json 由 PyTorch（float64）生成，这里用 TypeScript 引擎重算并比较。
 * 重新生成：cd python && uv run looplab fixtures
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  attention,
  combine,
  countParams,
  crossEntropy,
  gradientStep,
  linear,
  rmsnorm,
  rope,
  route,
  runLoop,
  scalarChain,
  swiglu,
  type ArchConfig,
  type Matrix,
} from "../src/index.ts";

const load = (name: string) => JSON.parse(readFileSync(resolve(import.meta.dirname, "../../../fixtures", `${name}.json`), "utf8"));
const TOL = 1e-9;
const close = (a: number[] | number[][], b: number[] | number[][]) => {
  const fa = (a as number[][]).flat?.() ?? a;
  const fb = (b as number[][]).flat?.() ?? b;
  expect(fa.length).toBe(fb.length);
  (fa as number[]).forEach((v, i) => expect(Math.abs(v - (fb as number[])[i]!)).toBeLessThan(TOL));
};

describe("fixtures · softmax / CE", () => {
  for (const c of load("softmax").cases) {
    it(`logits=${JSON.stringify(c.logits)} τ=${c.temperature}`, () => {
      const r = crossEntropy(c.logits, c.label, c.temperature);
      close(r.probs, c.probs);
      expect(Math.abs(r.loss - c.loss)).toBeLessThan(TOL);
      close(r.gradLogits, c.gradLogits);
    });
  }
});

describe("fixtures · attention", () => {
  const f = load("attention");
  it("scores / weights / output 与 PyTorch 一致", () => {
    const t = attention(f.X, { WQ: f.WQ, WK: f.WK, WV: f.WV });
    close(t.scores, f.scores);
    close(t.weights, f.weights);
    close(t.output, f.output);
  });
  it("修改最后一个 token 后，只有最后一行输出改变（两侧一致）", () => {
    const t = attention(f.XFutureChanged, { WQ: f.WQ, WK: f.WK, WV: f.WV });
    close(t.output, f.outputFutureChanged);
    close(f.output.slice(0, 3), f.outputFutureChanged.slice(0, 3));
  });
});

describe("fixtures · RoPE", () => {
  it("相邻成对旋转与 PyTorch 一致", () => {
    const f = load("rope");
    close(rope(f.x, f.base, f.offset), f.output);
  });
});

describe("fixtures · MoE", () => {
  for (const c of load("moe").cases) {
    it(`k=${c.k} mode=${c.mode}：路由、负载与稀疏输出一致`, () => {
      const logits = linear(c.h, c.routerWeight);
      const r = route(logits, c.k, c.mode);
      r.tokens.forEach((t, i) => {
        close(t.probs, c.probs[i]);
        expect(t.experts).toEqual(c.indices[i]);
        close(t.weights, c.weights[i]);
      });
      expect(r.counts).toEqual(c.counts);
      expect(Math.abs(r.balanceLoss - c.balanceLoss)).toBeLessThan(TOL);
      const out = combine(r, (e, t) => swiglu([c.h[t]] as Matrix, c.experts[e])[0]!);
      close(out.output, c.output);
      expect(r.dispatch.map((d) => d.length)).toEqual(c.tokensPerExpert);
    });
  }
});

describe("fixtures · loop gate", () => {
  const f = load("loop");
  it("逐轮门控更新与 PyTorch RoundGate 一致", () => {
    const steps = runLoop({ W: f.W, c: f.c }, f.s0, f.steps.length, { kind: "learned", perRound: f.gates });
    steps.forEach((s, i) => {
      close(s.candidate, f.steps[i].candidate);
      expect(Math.abs(s.beta - f.steps[i].beta)).toBeLessThan(TOL);
      close(s.next, f.steps[i].next);
    });
  });
  it("RMSNorm 与 d(w³x)/dw", () => {
    close(rmsnorm(f.rmsnormCheck.x), f.rmsnormCheck.y);
    const s = scalarChain(f.chain.w, f.chain.x, f.chain.T);
    expect(Math.abs(s.value - f.chain.value)).toBeLessThan(TOL);
    expect(Math.abs(s.grad - f.chain.grad)).toBeLessThan(TOL);
  });
});

describe("fixtures · gradient", () => {
  for (const c of load("gradient").cases) {
    it(`w=${c.w} b=${c.b}`, () => {
      const t = gradientStep(c);
      expect(Math.abs(t.loss - c.loss)).toBeLessThan(TOL);
      expect(Math.abs(t.dL_dw - c.dw)).toBeLessThan(TOL);
      expect(Math.abs(t.dL_db - c.db)).toBeLessThan(TOL);
      expect(Math.abs(t.next.w - c.nextW)).toBeLessThan(TOL);
    });
  }
});

describe("fixtures · 参数计数", () => {
  for (const row of load("params").rows) {
    it(`${row.name}：TS 公式 = Python 公式 = PyTorch 实际`, () => {
      const c = row.config;
      const cfg: ArchConfig = {
        d: c.d,
        heads: c.heads,
        vocab: c.vocab,
        context: c.context,
        prelude: c.prelude,
        core: c.core,
        coda: c.coda,
        T: c.T,
        ffn: c.ffn,
        E: c.E,
        k: c.k,
        f: c.f,
        gate: c.gate,
        tieEmbeddings: c.tie_embeddings,
      };
      const p = countParams(cfg);
      expect(p.total).toBe(row.formula);
      expect(p.total).toBe(row.actual);
      expect(p.effectiveDepth).toBe(row.effectiveDepth);
    });
  }
});
