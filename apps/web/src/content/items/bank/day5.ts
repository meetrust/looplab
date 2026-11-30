import { countParams, estimateBudget, REFERENCE_CONFIG, runLinearLoop } from "@looplab/core";
import type { ChoiceItem, EstimateItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem } from "../types";
import { dec, fmt, params, pick, tex, tuple } from "./util";
import { sub } from "../experiments";

/** Day 5 · Loop Transformer。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const betaBounds: ChoiceItem = {
  kind: "choice",
  id: "d5-beta-bounds",
  lesson: "day5",
  level: 1,
  topic: "门控的边界",
  question: "门控更新 $S_{r+1} = S_r + \\beta_r(\\hat S_{r+1} - S_r)$。如果每一轮都有 $\\beta \\equiv 0$，循环结束时 $S_T$ 是什么？",
  options: [
    { text: "零向量", wrong: { tag: "gate-bounds", why: "$\\beta = 0$ 时 $S_{r+1} = S_r$，状态保持不变，不会被清零。" } },
    { text: "$R_\\theta(S_0)$", wrong: { tag: "gate-bounds", why: "这是 $\\beta = 1$ 时第一轮的结果。" } },
    { text: "$S_0$：核心照常计算，但更新被关掉了" },
    { text: "$R_\\theta$ 连续作用 T 次的结果", wrong: { tag: "gate-bounds", why: "那是 $\\beta \\equiv 1$，退化为直接迭代。" } },
  ],
  correct: 2,
  hints: ["把 $\\beta = 0$ 代入更新公式。", "每一轮之后状态变了吗？"],
  explain:
    "$\\beta = 0$ 时 $S_{r+1} = S_r$，T 轮之后仍是 $S_0$；$\\beta = 1$ 时 $S_{r+1} = R_\\theta(S_r)$，退化为直接迭代。Loop Lab 的“边界 β = 0 / 1”按钮验证的就是这两种情况。",
};

const betaShape: ShapeItem = {
  kind: "shape",
  id: "d5-beta-shape",
  lesson: "day5",
  level: 1,
  topic: "β 的形状",
  hints: ["$w_r^\\top\\operatorname{RMSNorm}(S_r)$ 是一个内积。", "每个 token 一个 β，沿隐藏维度广播。"],
  variant(seed) {
    const [B, N, d] = params(seed, [2, 16, 256], (r) => [pick(r, [2, 4, 8]), pick(r, [5, 8, 12, 16]), pick(r, [64, 128, 256])]);
    return {
      question: `循环状态 $S_r$ 的形状是 ${tuple([B, N, d])}，第 r 轮门控 $\\beta_r = \\sigma(w_r^\\top\\operatorname{RMSNorm}(S_r) + b_r)$，$w_r\\in\\mathbb R^{${d}}$。$\\beta_r$ 的形状是？`,
      answer: [B, N, 1],
      traps: [
        { shape: [B, N, d], tag: "beta-per-token", why: "$w_r^\\top x$ 是内积，每个 token 只得到一个数，不是逐维的向量。" },
        { shape: [1], tag: "beta-per-token", why: "每个 token 各有自己的 β，不是所有 token 共用一个数。" },
        {
          shape: [B, N],
          tag: "beta-per-token",
          why: "少了最后一维 1：`proj` 是 $d\\to1$ 的线性层，保留这一维才能和 $(B, N, d)$ 直接广播相乘。",
        },
      ],
      explain: `\`proj\` 是 $d\\to1$ 的线性层：${tuple([B, N, d])} 变成 ${tuple([B, N, 1])}。每个 token 一个标量，相乘时沿 $d$ 广播。`,
    };
  },
};

const sharedCount: ChoiceItem = {
  kind: "choice",
  id: "d5-p1",
  lesson: "day5",
  level: 2,
  topic: "共享参数的计数",
  question: "核心有 1,000 个参数，每轮门控有 10 个参数。T = 4 时模型总参数是多少？",
  options: [
    { text: "1,010", wrong: { tag: "gates-per-round", why: "门控每轮一组，T = 4 时有 4 组，共 40 个参数。" } },
    { text: "1,040" },
    { text: "4,010", wrong: { tag: "loop-params-times-t", why: "核心被执行 4 次，但参数只存一份；门控也不是只有一组。" } },
    { text: "4,040", wrong: { tag: "loop-params-times-t", why: "4,000 是 4 个不共享核心的参数量；共享时核心只算一次。" } },
  ],
  correct: 1,
  hints: ["核心被执行 4 次，参数存了几份？", "门控是每轮一组，还是所有轮共用一组？"],
  explain: "核心只计一次：1,000；门控是 4 组独立参数：40。合计 1,040。如果换成 4 个不共享的核心，参数是 4,000 + 40。",
};

const gateStep: NumericItem = {
  kind: "numeric",
  id: "d5-gate-step",
  lesson: "day5",
  level: 2,
  topic: "一轮门控更新",
  hints: ["$S_{r+1} = S_r + \\beta(\\hat S_{r+1} - S_r)$。", "等价写法：$(1-\\beta)S_r + \\beta\\hat S_{r+1}$。"],
  variant(seed) {
    const [s, c, b] = params(
      seed,
      [2, 6, 0.25],
      (r) => [pick(r, [1, 2, 4, -2]), pick(r, [-2, 3, 5, 6, 10]), pick(r, [0.1, 0.25, 0.75, 0.9])],
      ([s, c]) => s !== c,
    );
    return {
      question: `把状态看成一个标量。本轮 $S_r = ${s}$，核心给出的候选 $\\hat S_{r+1} = ${c}$，门控 $\\beta = ${b}$。$S_{r+1}$ 是多少？`,
      fields: [{ id: "s", label: "S_{r+1}", answer: s + b * (c - s), abs: 1e-9, signed: true }],
      traps: [
        { field: "s", value: b * c, tag: "gate-interp", why: "丢掉了残差：$\\beta$ 乘候选之外，还要保留 $(1-\\beta)S_r$。" },
        { field: "s", value: b * s + (1 - b) * c, tag: "gate-interp", why: "系数放反了：β 乘的是本轮候选 $\\hat S_{r+1}$。" },
      ],
      explain: `$S_{r+1} = ${s} + ${b}\\times(${c} - ${s < 0 ? `(${s})` : s}) = ${dec(s + b * (c - s), 4)}$。β 越大越相信本轮计算，$\\beta = 1$ 时直接取候选。`,
    };
  },
};

const forwardOrder: OrderItem = {
  kind: "order",
  id: "d5-forward-order",
  lesson: "day5",
  level: 2,
  topic: "循环模型的前向",
  question: "把 Loop Transformer 一次前向的六个阶段排成正确顺序。",
  cards: [
    { id: "embed", text: "$E[X]$：查嵌入表" },
    { id: "prelude", text: "Prelude $P_\\alpha$，得到 $S_0$" },
    { id: "loop", text: "T 轮：Core $R_\\theta$ + 逐轮门控" },
    { id: "coda", text: "Coda $C_\\gamma$" },
    { id: "norm", text: "末层 RMSNorm" },
    { id: "head", text: "LM Head 得到 logits" },
  ],
  traps: [],
  hints: ["$S_0 = P_\\alpha(E[X])$，$Z = C_\\gamma(S_T)W_{\\text{out}}$。", "只有中间一段会重复执行。"],
  explain:
    "$S_0 = P_\\alpha(E[X])$，循环 T 轮得到 $S_T$，再经过 Coda、末层 RMSNorm 与 LM Head。只有 Core 重复执行，Prelude 与 Coda 各执行一次。",
};

const sharedGrad: NumericItem = {
  kind: "numeric",
  id: "d5-shared-grad",
  lesson: "day5",
  level: 3,
  topic: "共享参数的梯度",
  hints: ["把 T 次使用看成 T 个不同的 $w_i$，各自求偏导，再令 $w_i = w$。", "Autograd 对同一个 Parameter 的多处贡献做什么运算？"],
  variant(seed) {
    // w = T 时 $w^T x$ 恰好等于 $Tw^{T-1}x$，陷阱会和答案重合，所以排除
    const [w, x, T] = params(
      seed,
      [2, 3, 3],
      (r) => [pick(r, [2, 3, -2]), pick(r, [1, 2, 3]), pick(r, [2, 3, 4])],
      ([w, _x, T]) => w !== T,
    );
    return {
      question: `$f_w(x) = wx$，同一个 $w$ 连续作用 $T$ 次：$y = f_w(f_w(\\cdots f_w(x)))$。$w = ${w}$、$x = ${x}$、$T = ${T}$ 时，Autograd 算出的 $dy/dw$ 是多少？`,
      fields: [{ id: "g", label: "dy/dw", answer: T * w ** (T - 1) * x, integer: true, signed: true }],
      traps: [
        {
          field: "g",
          value: w ** (T - 1) * x,
          tag: "shared-grad-sum",
          why: `这是一次使用的贡献；${T} 次使用各贡献一份，Autograd 把它们相加。`,
        },
        { field: "g", value: w ** T * x, tag: "shared-grad-sum", why: "这是 $y$ 本身，不是导数。" },
      ],
      explain: `$y = w^{${T}}x$。展开成 $w_1w_2\\cdots w_{${T}}x$，每个 $w_i$ 的偏导是其余 ${T - 1} 个之积乘 $x$，即 $w^{${T - 1}}x = ${tex(w ** (T - 1) * x)}$。共 ${T} 份相加：$${T}w^{${T - 1}}x = ${tex(T * w ** (T - 1) * x)}$。`,
    };
  },
};

const detach: ChoiceItem = {
  kind: "choice",
  id: "d5-detach",
  lesson: "day5",
  level: 3,
  topic: "detach 的后果",
  question: "T = 4 轮循环。为了省显存，在第 2 轮结束后执行 `s = s.detach()`，然后继续第 3、4 轮。核心参数 θ 的梯度会怎样？",
  options: [
    { text: "不变，因为 detach 不改变前向的数值", wrong: { tag: "detach-loop", why: "前向数值确实不变，但反向传播在这里停下了。" } },
    { text: "变成 0，因为 θ 的计算图被切断", wrong: { tag: "detach-loop", why: "第 3、4 轮里 θ 仍然在计算图中，照样有梯度。" } },
    { text: "只剩第 3、4 轮的贡献，第 1、2 轮的贡献被截断" },
    {
      text: "只剩第 1、2 轮的贡献",
      wrong: { tag: "detach-loop", why: "方向反了：detach 切断的是往前（更早轮次）的路径，后面的轮次不受影响。" },
    },
  ],
  correct: 2,
  hints: ["θ 的梯度是 4 轮贡献之和。每一份贡献沿哪条路径传回 θ？", "第 1、2 轮的贡献要经过第 2 轮之后的状态 $S$ 才能到达损失。"],
  explain:
    "θ 的梯度是各轮贡献之和。第 3、4 轮直接用到 θ，贡献保留；第 1、2 轮的贡献要穿过第 2 轮之后的状态传回来，被 detach 截断。这就变成了截断训练，本项目要求完整展开。",
};

const kvCache: EstimateItem = {
  kind: "estimate",
  id: "d5-kv-cache",
  lesson: "day5",
  level: 4,
  topic: "循环轮数与 KV Cache",
  hints: ["每次 Block 执行都要缓存自己的 K 与 V，每个 token 各 d 个数。", "有效层数 $L_{\\text{eff}} = 1 + 2T + 1$；bf16 每个数 2 字节。"],
  variant(seed) {
    const [T, N] = params(seed, [8, 512], (r) => [pick(r, [2, 4, 6]), pick(r, [512, 1024, 2048])]);
    const c = { ...REFERENCE_CONFIG, T };
    const perToken = estimateBudget(c, countParams(c)).kvCacheBytesPerTokenBf16;
    const depth = countParams(c).effectiveDepth;
    return {
      question: `参考配置（$d = 256$，Prelude 1、Core 2、Coda 1）把循环轮数改成 $T = ${T}$。生成时缓存 ${fmt(N)} 个 token 的 KV Cache（bf16），大约要多少字节？`,
      answer: perToken * N,
      unit: "字节",
      explain: `$L_{\\text{eff}} = 1 + 2\\times${T} + 1 = ${depth}$。每次 Block 执行缓存 K、V 各 $d$ 个数：每 token $2\\times256\\times${depth}\\times2 = ${tex(perToken)}$ 字节，${fmt(N)} 个 token 共 ${fmt(perToken * N)} 字节（约 ${((perToken * N) / 1024 ** 2).toFixed(1)} MiB）。参数几乎不随 T 变，缓存却按 $L_{\\text{eff}}$ 线性增长。`,
    };
  },
};

const gatePee: PeeItem = {
  kind: "pee",
  id: "d5-gate-pee",
  lesson: "day5",
  level: 3,
  topic: "门控如何改变每轮的步子",
  hints: ["把 $\\hat S = aS$ 代入 $S + \\beta(\\hat S - S)$，看每一轮 $S$ 乘了几。", "每轮都乘同一个数，T 轮之后是它的 T 次方。"],
  variant(seed) {
    const [a, s0, beta, T] = params(
      seed,
      [2, 1, 0.5, 3],
      (r) => [pick(r, [2, 3, 0.5]), pick(r, [1, 2, 4]), pick(r, [0.25, 0.5, 0.75]), pick(r, [2, 3, 4])],
      ([a, s0, b, T]) => {
        const ans = s0 * (1 + b * (a - 1)) ** T;
        const traps = [s0 * a ** T, s0 * (1 + b * (a ** T - 1)), s0 * (b * a) ** T, s0];
        return traps.every((t) => Math.abs(t - ans) > 0.05);
      },
    );
    const traj = runLinearLoop(a, s0, T, beta);
    const answer = Number(traj.at(-1)!.toFixed(2));
    const factor = 1 + beta * (a - 1);
    return {
      question: `把循环状态看成一个标量。核心是 $R(s) = ${a}s$，从 $S_0 = ${s0}$ 出发，每轮做门控更新 $S_{r+1} = S_r + \\beta(R(S_r) - S_r)$，固定 $\\beta = ${beta}$，共 $T = ${T}$ 轮。先预测 $S_{${T}}$（两位小数）并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: `${T} 轮后的状态 S${sub(T)}`, answer, abs: 0.01 },
      experiment: { kind: "loop-gate", a, s0, betas: [0, 0.25, 0.5, 0.75, 1], Ts: [1, 2, 3, 4, 5], target: { beta, T } },
      task: `把 $\\beta$ 调到 ${beta}、$T$ 调到 ${T}，读出 $S_{${T}}$。`,
      explanations: [
        {
          text: "门控只在最后一轮把结果和 $S_0$ 插值一次",
          wrong: { tag: "gate-compounds", why: "β 每一轮都起作用，影响会逐轮累积成乘方。" },
        },
        {
          text: "β 小于 1 时，核心执行的次数变少了",
          wrong: { tag: "gate-not-halting", why: `${T} 轮的核心计算全部照常执行，β 只改变每一轮的更新幅度。` },
        },
        {
          text: `每一轮都在旧状态和候选之间插值：放大倍数从 ${a} 变成 $1 + \\beta(${a} - 1) = ${dec(factor, 3)}$，T 轮后是它的 T 次方`,
        },
        {
          text: "β 乘在旧状态上，所以 β 越大，状态变化越小",
          wrong: { tag: "gate-interp", why: "β 乘的是候选与旧状态之差：β 越大越接近 $R(S)$，$\\beta = 1$ 时就是直接迭代。" },
        },
      ],
      correct: 2,
      traps: [
        {
          value: Number((s0 * a ** T).toFixed(2)),
          tag: "gate-compounds",
          why: `这是不加门控（$\\beta = 1$）直接迭代 ${T} 轮的结果；门控把每一轮的倍数从 ${a} 变成 ${dec(factor, 3)}。`,
        },
        {
          value: Number((s0 * (1 + beta * (a ** T - 1))).toFixed(2)),
          tag: "gate-compounds",
          why: "这是先迭代 T 轮、最后插值一次的结果；门控在每一轮都起作用。",
        },
        {
          value: Number((s0 * (beta * a) ** T).toFixed(2)),
          tag: "gate-interp",
          why: "丢掉了残差：每轮除了 $\\beta\\hat S$，还保留 $(1-\\beta)S$。",
        },
        { value: s0, tag: "gate-bounds", why: "只有 $\\beta = 0$ 时状态才保持 $S_0$。" },
      ],
      explain: `每轮 $S \\leftarrow S + ${beta}(${a}S - S) = ${dec(factor, 3)}\\,S$，所以 $S_{${T}} = ${s0}\\times${dec(factor, 3)}^{${T}} = ${dec(traj.at(-1)!, 4)}$。核心照常执行 ${T} 次；β 决定的是每一步走多远，而不是走几步。`,
    };
  },
};

export const DAY5: Item[] = [betaBounds, betaShape, sharedCount, gateStep, forwardOrder, sharedGrad, detach, gatePee, kvCache];
