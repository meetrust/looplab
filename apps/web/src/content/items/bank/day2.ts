import { softmax } from "@looplab/core";
import type { ChoiceItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem, StepsItem } from "../types";
import { dec, params, pick, tuple } from "./util";

/** Day 2 · 自回归语言建模。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const logits: ChoiceItem = {
  kind: "choice",
  id: "d2-logits",
  lesson: "day2",
  level: 1,
  topic: "logits 与概率",
  question: "某个位置的 logits 是 $[2, -1, 0.5]$。下面哪句话正确？",
  options: [
    { text: "第 2 个 token 的概率是 −1", wrong: { tag: "logits-are-probs", why: "概率不能为负；−1 只是未归一化的分数。" } },
    {
      text: "第 1 个 token 的概率是 $2 / (2 - 1 + 0.5)$",
      wrong: { tag: "softmax-normalize", why: "直接除以 logits 之和不是 Softmax：和可能为 0 或负数。Softmax 先取指数再归一化。" },
    },
    { text: "这组 logits 不合法，必须先裁剪到 $[0, 1]$", wrong: { tag: "logits-are-probs", why: "logits 没有取值范围的限制。" } },
    { text: "logits 可以为负、和也不必为 1，经过 Softmax 才是概率" },
  ],
  correct: 3,
  hints: ["logits 有没有取值范围的限制？", "Softmax 对每一项先做什么，再做什么？"],
  explain: "logits 是未归一化的分数，可以为负、和任意。Softmax 先取指数（全变成正数），再除以总和，才得到和为 1 的概率。",
};

const logitsShape: ShapeItem = {
  kind: "shape",
  id: "d2-logits-shape",
  lesson: "day2",
  level: 1,
  topic: "Bigram 的输出形状",
  hints: ["训练时每个位置都要预测下一个字符。", "每个位置对词表里的每个候选各给一个分数。"],
  variant(seed) {
    const [B, N, V] = params(
      seed,
      [4, 8, 65],
      (r) => [pick(r, [2, 4, 8, 16]), pick(r, [8, 16, 32, 64]), pick(r, [65, 96, 354])],
      ([b, n]) => b !== n,
    );
    return {
      question: `Bigram LM 的参数是一张 ${tuple([V, V])} 的 logits 表，前向时按上一个字符的下标查表。输入 \`idx\` 的形状是 ${tuple([B, N])}，输出 logits 的形状是？`,
      answer: [B, N, V],
      traps: [
        { shape: [B, N], tag: "logits-shape", why: `漏了词表维：每个位置对 ${V} 个候选各给一个分数。` },
        { shape: [B, V], tag: "logits-shape", why: "训练时每个位置都预测下一个字符，不只最后一个位置。" },
        { shape: [V, V], tag: "logits-shape", why: "这是参数表的形状；前向是按下标查表，每个位置取出其中一行。" },
      ],
      explain: `每个位置用上一个字符的下标取出表中一行（长度 ${V}）：${tuple([B, N])} 个位置各一行，得到 ${tuple([B, N, V])}。一次前向给出 $B\\cdot N$ 个训练信号。`,
    };
  },
};

const ceUniform: ChoiceItem = {
  kind: "choice",
  id: "d2-p1",
  lesson: "day2",
  level: 2,
  topic: "交叉熵的起点",
  question: "一个完全没训练的模型对 $V=64$ 个字符给出均匀分布。它的交叉熵约是多少？",
  options: [
    { text: "0", wrong: { tag: "ce-uniform", why: "损失为 0 意味着正确字符的概率是 1，均匀分布做不到。" } },
    { text: "1", wrong: { tag: "ce-uniform", why: "交叉熵是 $-\\log p$，没有上限 1；$p = 1/64$ 时约 4.16。" } },
    { text: "$\\log 64\\approx 4.16$" },
    { text: "64", wrong: { tag: "ce-uniform", why: "64 是 $1/p$；交叉熵取的是对数 $-\\log p$。" } },
  ],
  correct: 2,
  hints: ["均匀分布下每个字符的概率是多少？", "交叉熵 $= -\\log p(\\text{正确字符})$。"],
  explain:
    "每个字符概率都是 $1/64$，$-\\log(1/64)=\\log 64\\approx4.16$。这是任何训练曲线的起点参照：损失低于 $\\log V$ 才说明学到了东西。",
};

const cePpl: NumericItem = {
  kind: "numeric",
  id: "d2-ce-ppl",
  lesson: "day2",
  level: 2,
  topic: "交叉熵与困惑度",
  hints: ["PyTorch 的交叉熵用自然对数：$-\\ln p$。", "困惑度是平均损失的指数：$e^{\\mathcal L}$。"],
  variant(seed) {
    const [p, L] = params(seed, [0.25, 2], (r) => [pick(r, [0.5, 0.25, 0.2, 0.1, 0.05]), pick(r, [1, 1.5, 2, 2.5, 3])]);
    return {
      question: `模型给正确 token 的概率是 ${p}，这一个位置的交叉熵是多少？另一次评估中，验证集的平均损失是 ${L}，对应的困惑度是多少？`,
      fields: [
        { id: "ce", label: "交叉熵", answer: -Math.log(p) },
        { id: "ppl", label: "困惑度", answer: Math.exp(L) },
      ],
      traps: [
        { field: "ce", value: -Math.log2(p), tag: "ce-log-base", why: "这是以 2 为底（比特）；PyTorch 的交叉熵用自然对数。" },
        { field: "ce", value: -Math.log10(p), tag: "ce-log-base", why: "这是以 10 为底；交叉熵用自然对数。" },
        { field: "ppl", value: 2 ** L, tag: "ce-log-base", why: "损失是以 e 为底的，困惑度也要用 $e^{\\mathcal L}$。" },
        { field: "ppl", value: 10 ** L, tag: "ce-log-base", why: "损失是以 e 为底的，困惑度也要用 $e^{\\mathcal L}$。" },
      ],
      explain: `$-\\ln ${p} = ${dec(-Math.log(p), 4)}$；$e^{${L}} = ${dec(Math.exp(L), 3)}$。困惑度可以理解为模型平均在多少个等可能的选项之间犹豫。`,
    };
  },
};

const pipeline: OrderItem = {
  kind: "order",
  id: "d2-pipeline",
  lesson: "day2",
  level: 2,
  topic: "训练的数据流",
  question: "把一次字符级语言模型的训练按数据流排成正确顺序。",
  cards: [
    { id: "text", text: "读入原始文本" },
    { id: "encode", text: "`encode` 成整数下标序列" },
    { id: "batch", text: "`get_batch` 取窗口 x，以及右移一位的 y" },
    { id: "forward", text: "前向得到 $(B, N, V)$ 的 logits" },
    { id: "loss", text: "展平成 $(B\\cdot N, V)$ 与 $(B\\cdot N,)$，算交叉熵" },
  ],
  traps: [],
  hints: ["模型只认识整数下标。", "x 与 y 来自同一段文本，y 比 x 晚一个位置。"],
  explain: "文本 → 下标 → 采样窗口（y 是 x 右移一位）→ 前向得到每个位置的 logits → 展平后与目标算交叉熵。",
};

const ceSteps: StepsItem = {
  kind: "steps",
  id: "d2-ce-steps",
  lesson: "day2",
  level: 3,
  topic: "交叉熵的梯度",
  question: "推导交叉熵对 logits 的梯度 $\\partial\\,\\mathrm{CE}/\\partial z_i$（正确类别为 $y$），每一步从三个候选里选出正确的下一步。",
  steps: [
    {
      prompt: "把交叉熵写成 logits 的函数",
      options: [
        {
          text: "$\\mathrm{CE} = -\\log z_y$",
          wrong: { tag: "logits-are-probs", why: "$z_y$ 是 logit 不是概率，可以为负，不能直接取 log。" },
        },
        { text: "$\\mathrm{CE} = -z_y + \\log\\sum_j e^{z_j}$" },
        {
          text: "$\\mathrm{CE} = -z_y + \\sum_j z_j$",
          wrong: { tag: "softmax-normalize", why: "归一化项是 $\\log\\sum_j e^{z_j}$，不是 logits 之和。" },
        },
      ],
      correct: 1,
    },
    {
      prompt: "求 $\\dfrac{\\partial}{\\partial z_i}\\log\\sum_j e^{z_j}$",
      options: [
        { text: "$\\dfrac{e^{z_i}}{\\sum_j e^{z_j}} = p_i$" },
        { text: "$e^{z_i}$", wrong: { tag: "chain-rule-missing", why: "漏了外层 log 的导数 $1/\\sum_j e^{z_j}$。" } },
        { text: "$\\dfrac{1}{\\sum_j e^{z_j}}$", wrong: { tag: "chain-rule-missing", why: "漏了内层 $e^{z_i}$ 对 $z_i$ 的导数。" } },
      ],
      correct: 0,
    },
    {
      prompt: "合起来",
      options: [
        { text: "$p_i$", wrong: { tag: "chain-rule-missing", why: "漏了 $-z_y$ 这一项：它对 $z_y$ 的导数是 −1。" } },
        { text: "$\\mathbb 1[i = y] - p_i$", wrong: { tag: "gradient-sign", why: "符号反了：沿这个方向走会增大损失。" } },
        { text: "$p_i - \\mathbb 1[i = y]$" },
      ],
      correct: 2,
    },
  ],
  hints: [
    "$\\mathrm{CE} = -\\log p_y$，把 $p_y$ 的 Softmax 公式代进去，取对数后分子分母拆开。",
    "$\\log\\sum_j e^{z_j}$ 求导用链式法则：外层是 log，内层是指数和。",
  ],
  explain:
    "$\\mathrm{CE} = -z_y + \\log\\sum_j e^{z_j}$，第二项对 $z_i$ 的导数是 $p_i$，第一项只对 $z_y$ 有导数 −1。合起来 $p_i - \\mathbb 1[i=y]$：梯度之和为 0，正确类别越接近 1，梯度越小。",
};

const LOGITS: number[][] = [
  [2, 1, 0],
  [3, 1, 0],
  [1, 0.5, 0],
  [2, 0, -1],
  [1.5, 1, 0],
];
const TAUS = [0.25, 0.5, 1, 2, 4];
const maxP = (z: number[], tau: number) => Math.max(...softmax(z, tau));
const two = (v: number) => v.toFixed(2);

const temperature: PeeItem = {
  kind: "pee",
  id: "d2-temp-pee",
  lesson: "day2",
  level: 3,
  topic: "温度与 Softmax",
  hints: ["除以 τ 等于把 logits 之间的差距缩放 1/τ 倍。", "τ < 1 时差距被放大，最大的一项更占优。"],
  variant(seed) {
    const [zi, tau] = params(
      seed,
      [0, 0.25],
      (r) => [pick(r, [0, 1, 2, 3, 4]), pick(r, [0.25, 0.5, 2, 4])],
      ([zi, tau]) => {
        const z = LOGITS[zi]!;
        const a = maxP(z, tau);
        return Math.abs(a - maxP(z, 1)) > 0.03 && Math.abs(a - maxP(z, 1 / tau)) > 0.03;
      },
    );
    const z = LOGITS[zi]!;
    const answer = Number(two(maxP(z, tau)));
    const zs = `[${z.join(", ")}]`;
    return {
      question: `logits 为 $${zs}$，$\\tau = 1$ 时最大概率是 ${two(maxP(z, 1))}。先预测 $\\tau = ${tau}$ 时的最大概率（两位小数），锁定后再到实验里验证，最后选出解释。`,
      predict: { label: `τ = ${tau} 时的最大概率`, answer, abs: 0.01 },
      experiment: { kind: "softmax-temp", logits: z, taus: TAUS, target: tau },
      task: `把 τ 调到 ${tau}，读出最大概率。`,
      explanations: [
        { text: "除以 τ 把 logits 之间的差距缩放了 1/τ 倍，而 Softmax 对差距是指数敏感的" },
        { text: "τ 改变了 logits 的大小顺序", wrong: { tag: "temperature", why: "τ > 0 时除法不改变顺序：最大的仍然最大。" } },
        {
          text: "τ 越小，Softmax 越接近均匀分布",
          wrong: { tag: "temperature", why: "方向反了：τ → 0 时差距被无限放大，分布趋向 one-hot。" },
        },
        {
          text: "温度只影响采样，Softmax 的输出不变",
          wrong: { tag: "temp-before-softmax", why: "温度除的正是 Softmax 的输入，输出当然会变；“只影响采样”说的是训练时固定 τ = 1。" },
        },
      ],
      correct: 0,
      traps: [
        { value: Number(two(maxP(z, 1))), tag: "temperature", why: "温度会改变概率：除以 τ 等于把 logits 的差距缩放 1/τ 倍。" },
        {
          value: Number(two(maxP(z, 1 / tau))),
          tag: "temperature",
          why: `这是 τ = ${1 / tau} 时的值：τ 的作用方向记反了，τ 越小分布越尖。`,
        },
      ],
      explain: `$\\operatorname{softmax}(z/\\tau)$：τ = ${tau} 时 logits 变成 $[${z.map((v) => dec(v / tau, 2)).join(", ")}]$，最大概率 ${two(maxP(z, tau))}。差距放大（τ < 1）分布变尖，差距缩小（τ > 1）分布变平。`,
    };
  },
};

const pplWord: NumericItem = {
  kind: "numeric",
  id: "d2-ppl-word",
  lesson: "day2",
  level: 4,
  topic: "换一种切分的困惑度",
  hints: ["一个词的负对数概率是它各个字符的负对数概率之和。", "先算每词的平均损失（nats），再取指数。"],
  variant(seed) {
    const [L, c] = params(seed, [1.2, 5], (r) => [pick(r, [0.8, 1, 1.2, 1.5]), pick(r, [4, 5, 6])]);
    return {
      question: `一个字符级模型在验证集上的损失是 ${L} nats / 字符。如果平均每个词（连同后面的空格）有 ${c} 个字符，换算成“每词困惑度”大约是多少？`,
      fields: [{ id: "ppl", label: "每词困惑度", answer: Math.exp(L * c), rel: 5e-3 }],
      traps: [
        { field: "ppl", value: Math.exp(L), tag: "ppl-unit", why: "这是每字符困惑度；一个词由多个字符组成，负对数概率要累加。" },
        { field: "ppl", value: c * Math.exp(L), tag: "ppl-unit", why: "困惑度不能按字符数相乘；要累加的是损失（指数上的部分）。" },
      ],
      explain: `每词平均损失 $${c}\\times${L} = ${dec(L * c, 2)}$ nats，困惑度 $e^{${dec(L * c, 2)}}\\approx${dec(Math.exp(L * c), 1)}$；每字符困惑度只有 $e^{${L}}\\approx${dec(Math.exp(L), 2)}$。比较困惑度之前，先换算到同一种切分。`,
    };
  },
};

export const DAY2: Item[] = [logits, logitsShape, ceUniform, cePpl, pipeline, ceSteps, temperature, pplWord];
