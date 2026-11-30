import { broadcastAlign, numel } from "@looplab/core";
import type { BugItem, ChoiceItem, EstimateItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem, StepsItem } from "../types";
import { dec, fmt, params, pick, sci, tex, tuple } from "./util";

/** 预备模块：矩阵形状、链式法则、数值稳定。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const matvec: ChoiceItem = {
  kind: "choice",
  id: "p0-p1",
  lesson: "prep",
  level: 1,
  topic: "矩阵与向量",
  question: "向量 $x$ 形状为 $(3,)$，矩阵 $W$ 形状为 $(4, 3)$。哪一个表达式合法？",
  options: [
    { text: "$x W$", wrong: { tag: "matmul-shape", why: "$x$ 放在左边当行向量 $(1, 3)$，与 $(4, 3)$ 相乘的内维是 3 与 4，不相等。" } },
    { text: "$W x$" },
    {
      text: "$x W^\\top W$ 以外都不合法",
      wrong: { tag: "matmul-shape", why: "$xW^\\top W$ 确实合法，但 $Wx$ 同样合法，所以“以外都不合法”不成立。" },
    },
    { text: "都不合法", wrong: { tag: "matmul-shape", why: "一维向量既能当行也能当列；$Wx$ 的内维 3 = 3，合法。" } },
  ],
  correct: 1,
  hints: ["一维向量放在矩阵右边时当作列向量 $(3, 1)$。", "逐个检查相乘的两个内维是否相等。"],
  explain: "$W x$ 的内维是 3 = 3，结果形状 $(4,)$。PyTorch 的 `nn.Linear` 正是按 $y = x W^\\top$ 实现的，权重形状写成 (out, in)。",
};

const broadcast: ShapeItem = {
  kind: "shape",
  id: "p0-broadcast",
  lesson: "prep",
  level: 1,
  topic: "三维广播",
  hints: ["从最后一维开始对齐，缺少的维度在左边补 1。", "每一维上，大小为 1 的一方扩展成另一方的大小。"],
  variant(seed) {
    const [B, N, d] = params(
      seed,
      [2, 5, 4],
      (r) => [pick(r, [2, 3, 4, 8]), pick(r, [3, 5, 6, 7]), pick(r, [2, 4, 8, 16])],
      ([b, n, k]) => b !== n && n !== k && b !== k,
    );
    return {
      question: `张量 $a$ 的形状是 ${tuple([B, N, 1])}，张量 $c$ 的形状是 ${tuple([N, d])}。$a + c$ 的形状是？`,
      answer: [B, N, d],
      traps: [
        { shape: [N, d], tag: "broadcast-rule", why: `漏了 batch 维：$c$ 在左边补 1 成 ${tuple([1, N, d])}，再扩展成 ${B}。` },
        { shape: [B, N, 1], tag: "broadcast-rule", why: `大小为 1 的维度会扩展成对方的大小：最后一维 1 对 ${d}，结果是 ${d}。` },
      ],
      explain: `从最后一维对齐：${tuple([B, N, 1])} 与 ${tuple([1, N, d])}。逐维取较大的一方（另一方必须是 1 或相等），得到 ${tuple([B, N, d])}。`,
    };
  },
};

const chain: NumericItem = {
  kind: "numeric",
  id: "p0-chain",
  lesson: "prep",
  level: 2,
  topic: "链式法则",
  hints: ["令 $u = ax + b$，先对外层 $u^n$ 求导，再乘内层 $du/dx$。", "$\\dfrac{d}{dx}(ax+b)^n = n(ax+b)^{n-1}\\cdot a$。"],
  variant(seed) {
    const [a, b, n, x0] = params(
      seed,
      [3, 1, 2, 1],
      (r) => [pick(r, [2, 3, 4]), pick(r, [-1, 1, 2]), pick(r, [2, 3]), pick(r, [1, 2])],
      ([a, b, n, x]) => Math.abs(a * x + b) >= 2 && a !== n,
    );
    const u = a * x0 + b;
    const answer = n * a * u ** (n - 1);
    const fx = `(${a}x ${b < 0 ? "-" : "+"} ${Math.abs(b)})^{${n}}`;
    return {
      question: `$f(x) = ${fx}$。求 $f'(${x0})$。`,
      fields: [{ id: "d", label: `f′(${x0})`, answer, integer: true }],
      traps: [
        { field: "d", value: n * u ** (n - 1), tag: "chain-rule-missing", why: `漏乘了内层导数 $a = ${a}$：$(ax+b)' = ${a}$。` },
        { field: "d", value: a * u ** (n - 1), tag: "power-rule", why: `幂函数求导时丢了系数 $n = ${n}$。` },
        { field: "d", value: n * a * u ** n, tag: "power-rule", why: `求导后指数要减 1：是 $u^{${n - 1}}$，不是 $u^{${n}}$。` },
      ],
      explain: `令 $u = ${a}x ${b < 0 ? "-" : "+"} ${Math.abs(b)}$，在 $x = ${x0}$ 处 $u = ${u}$。$f'(x) = ${n}u^{${n - 1}}\\cdot ${a}$，代入得 ${fmt(answer)}。`,
    };
  },
};

const central: NumericItem = {
  kind: "numeric",
  id: "p0-central",
  lesson: "prep",
  level: 2,
  topic: "中心差分",
  hints: ["中心差分在 $x$ 两侧各取一点：$x+h$ 与 $x-h$，分母是两点的距离 $2h$。", "展开 $(x\\pm h)^3$ 后相减，奇次项留下。"],
  variant(seed) {
    const [x0, h] = params(seed, [2, 0.1], (r) => [pick(r, [1, 2, 3]), pick(r, [0.05, 0.1, 0.2])]);
    const f = (x: number) => x ** 3;
    const est = (f(x0 + h) - f(x0 - h)) / (2 * h);
    return {
      question: `用步长 $h = ${h}$ 的中心差分估计 $f(x) = x^3$ 在 $x = ${x0}$ 处的导数。估计值是多少？它比真实导数大多少？`,
      fields: [
        { id: "est", label: "中心差分估计值", answer: est, rel: 1e-5 },
        { id: "err", label: "估计值 − 真实导数", answer: h * h, rel: 1e-3 },
      ],
      traps: [
        {
          field: "est",
          value: (f(x0 + h) - f(x0)) / h,
          tag: "central-diff",
          why: `这是前向差分 $(f(x+h)-f(x))/h$，误差是 $h$ 量级（这里多出 $3xh = ${dec(3 * x0 * h)}$）。`,
        },
        {
          field: "est",
          value: (f(x0 + h) - f(x0 - h)) / h,
          tag: "central-diff",
          why: "分母要用两点之间的距离 $2h$，只除以 $h$ 会得到两倍。",
        },
        { field: "est", value: 3 * x0 * x0, tag: "central-diff", why: "这是真实导数 $3x^2$；题目问的是差分公式给出的估计值。" },
      ],
      explain: `$\\dfrac{(x+h)^3-(x-h)^3}{2h} = 3x^2 + h^2$。$x = ${x0}$、$h = ${h}$ 时为 ${dec(est, 6)}，比真实导数 ${3 * x0 * x0} 大 $h^2 = ${dec(h * h, 6)}$。前向差分的误差是 $h$ 量级，中心差分是 $h^2$ 量级。`,
    };
  },
};

const lseOrder: OrderItem = {
  kind: "order",
  id: "p0-lse-order",
  lesson: "prep",
  level: 2,
  topic: "稳定的 log-sum-exp",
  question: "把稳定计算 $\\log\\sum_j e^{z_j}$ 的六步排成正确顺序（输入可能大到 1000）。",
  cards: [
    { id: "max", text: "$m = \\max_j z_j$" },
    { id: "sub", text: "每一项减去 $m$：$z_j - m$" },
    { id: "exp", text: "每一项取 $\\exp$" },
    { id: "sum", text: "求和" },
    { id: "log", text: "取 $\\log$" },
    { id: "add", text: "加回 $m$" },
  ],
  traps: [
    { first: "exp", second: "sub", tag: "lse-overflow", why: "先取 exp 再减 $m$：$e^{1000}$ 在减之前就已经溢出。" },
    {
      first: "add",
      second: "log",
      tag: "lse-overflow",
      why: "$m$ 要在 log 之外加回：$\\log\\sum_j e^{z_j} = m + \\log\\sum_j e^{z_j-m}$。",
    },
  ],
  hints: ["哪一步必须在取 exp 之前完成，才能避免溢出？", "等式 $\\log\\sum_j e^{z_j} = m + \\log\\sum_j e^{z_j-m}$ 从右往左读。"],
  explain:
    "$m = \\max z$，减去后最大的一项是 $e^0 = 1$，不会溢出；求和、取 log 之后再加回 $m$。PyTorch 的 `torch.logsumexp` 与交叉熵内部都是这样实现的。",
};

const sigmoidSteps: StepsItem = {
  kind: "steps",
  id: "p0-sigmoid-steps",
  lesson: "prep",
  level: 3,
  topic: "σ 的导数",
  question: "推导 $\\sigma(x) = (1+e^{-x})^{-1}$ 的导数，每一步从三个候选里选出正确的下一步。",
  steps: [
    {
      prompt: "对 $\\sigma(x) = (1+e^{-x})^{-1}$ 求导",
      options: [
        { text: "$\\sigma'(x) = \\dfrac{e^{-x}}{(1+e^{-x})^2}$" },
        {
          text: "$\\sigma'(x) = -\\dfrac{e^{-x}}{(1+e^{-x})^2}$",
          wrong: { tag: "chain-rule-missing", why: "内层 $(1+e^{-x})' = -e^{-x}$ 还带一个负号，和外层的负号相消。" },
        },
        {
          text: "$\\sigma'(x) = -(1+e^{-x})^{-2}$",
          wrong: { tag: "chain-rule-missing", why: "只对外层求了导，漏乘内层导数 $-e^{-x}$。" },
        },
      ],
      correct: 0,
    },
    {
      prompt: "把结果拆成两个因子的乘积",
      options: [
        {
          text: "$\\dfrac{1}{1+e^{-x}}\\cdot\\dfrac{1}{1+e^{-x}}$",
          wrong: { tag: "sigmoid-derivative", why: "分子里的 $e^{-x}$ 丢了：这个乘积是 $\\sigma^2$，不等于上一步的结果。" },
        },
        { text: "$\\dfrac{1}{1+e^{-x}}\\cdot\\dfrac{e^{-x}}{1+e^{-x}}$" },
        {
          text: "$\\dfrac{e^{-x}}{1+e^{-x}}\\cdot e^{-x}$",
          wrong: { tag: "sigmoid-derivative", why: "分母只剩一个 $(1+e^{-x})$，分子多了一个 $e^{-x}$，乘积不再等于原式。" },
        },
      ],
      correct: 1,
    },
    {
      prompt: "把第二个因子 $\\dfrac{e^{-x}}{1+e^{-x}}$ 写成 $\\sigma$ 的函数",
      options: [
        {
          text: "它等于 $\\sigma(x)$，所以 $\\sigma' = \\sigma^2$",
          wrong: {
            tag: "sigmoid-derivative",
            why: "$\\sigma$ 的分子是 1 而不是 $e^{-x}$。$x = 2$ 时 $\\sigma \\approx 0.88$，这个因子约 0.12。",
          },
        },
        {
          text: "它等于 $1 + \\sigma(x)$，所以 $\\sigma' = \\sigma(1+\\sigma)$",
          wrong: { tag: "sigmoid-derivative", why: "这个因子小于 1，不可能等于 $1+\\sigma$；两个因子相加应为 1。" },
        },
        { text: "它等于 $1 - \\sigma(x)$，所以 $\\sigma' = \\sigma(1-\\sigma)$" },
      ],
      correct: 2,
    },
  ],
  hints: ["第一步用链式法则：外层 $u^{-1}$，内层 $u = 1 + e^{-x}$。", "$\\dfrac{e^{-x}}{1+e^{-x}} + \\dfrac{1}{1+e^{-x}} = 1$。"],
  explain:
    "$\\sigma' = \\dfrac{e^{-x}}{(1+e^{-x})^2} = \\sigma\\cdot\\dfrac{e^{-x}}{1+e^{-x}} = \\sigma(1-\\sigma)$。σ 接近 0 或 1 时导数接近 0：Day 5 的门控饱和后梯度很小，原因就在这里。",
};

const lseBug: BugItem = {
  kind: "bug",
  id: "p0-lse-bug",
  lesson: "prep",
  level: 3,
  topic: "数值稳定的实现",
  question: "下面的 `log_sum_exp` 输入 `[1000, 1000]` 时报溢出错误，而且就算不溢出，结果也不对。点出错的那一行，再选改法。",
  lines: ["def log_sum_exp(z):", "    m = max(z)", "    s = sum(math.exp(v) for v in z)", "    return m + math.log(s)"],
  bugLine: 2,
  lineNotes: [
    "第 1 行只是函数签名。",
    "第 2 行正确：先取最大值 $m$。",
    "",
    "第 4 行本身正确：$m$ 在 log 之外加回。问题是 $s$ 没有减去 $m$，所以这里多加了一个 $m$。",
  ],
  fixes: [
    {
      text: "把第 4 行改成 `return math.log(s)`",
      wrong: {
        tag: "lse-overflow",
        why: "数学上对了，但 $s$ 仍然是 $\\sum_j e^{z_j}$：`math.exp(1000)` 照样溢出。",
      },
    },
    { text: "把第 3 行改成 `s = sum(math.exp(v - m) for v in z)`" },
    {
      text: "把第 2 行改成 `m = min(z)`",
      wrong: {
        tag: "lse-overflow",
        why: "第 3 行根本没有用到 $m$，改它不影响溢出；而且即使减去最小值，`[0, 1000]` 也要算 $e^{1000}$。",
      },
    },
  ],
  correctFix: 1,
  hints: ["$m$ 应该在哪一步被减掉？", "$\\log\\sum_j e^{z_j} = m + \\log\\sum_j e^{z_j - m}$：对照第 3、4 行。"],
  explain:
    "稳定写法是 $m + \\log\\sum_j e^{z_j-m}$：第 3 行要对 $z_j - m$ 取 exp，最大的一项是 $e^0 = 1$，不会溢出。原代码既溢出，又在结果里多加了一次 $m$。",
};

const flops: EstimateItem = {
  kind: "estimate",
  id: "p0-flops",
  lesson: "prep",
  level: 4,
  topic: "矩阵乘法的计算量",
  hints: ["把 $(B, N, d)$ 看成 $(B\\cdot N, d)$ 的矩阵，乘以 $(d, f)$。", "每个输出元素要做 $d$ 次乘加，1 次乘加记作 2 FLOPs。"],
  variant(seed) {
    const [B, N, d, m] = params(seed, [8, 512, 256, 4], (r) => [
      pick(r, [4, 8, 16, 32]),
      pick(r, [128, 256, 512, 1024]),
      pick(r, [128, 256, 512]),
      pick(r, [2, 4]),
    ]);
    const f = d * m;
    const answer = 2 * B * N * d * f;
    return {
      question: `形状 ${tuple([B, N, d])} 的张量经过 \`nn.Linear(${d}, ${f})\`（不计 bias）。一次前向大约多少 FLOPs？1 次乘加记作 2 FLOPs，可以写成 \`2.1e9\` 这样的科学计数。`,
      answer,
      unit: "FLOPs",
      explain: `相当于 $(B\\cdot N, d)$ 乘 $(d, f)$：输出有 $B\\cdot N\\cdot f$ 个元素，每个做 $d$ 次乘加。$2BNdf = 2\\times${B}\\times${N}\\times${d}\\times${f} = ${tex(answer)}$，约 ${sci(answer)}。`,
    };
  },
};

const broadcastPee: PeeItem = {
  kind: "pee",
  id: "p0-broadcast-pee",
  lesson: "prep",
  level: 3,
  topic: "形状差一个 1 的静默广播",
  hints: ["从最后一维对齐：$(N,)$ 在左边补 1，变成 $(1, N)$。", "逐维取不为 1 的那个：第 0 维 $N$ 与 1，第 1 维 1 与 $N$。"],
  variant(seed) {
    const [N] = params(seed, [4], (r) => [pick(r, [3, 5, 6, 8])]);
    const shapes = [[N, 1], [N], [1, N], [2, N]];
    const target = 1;
    const answer = numel(broadcastAlign([N, 1], shapes[target]!).shape!);
    return {
      question: `回归模型输出 $\\hat y$ 的形状是 ${tuple([N, 1])}，标签 $y$ 的形状是 ${tuple([N])}。计算 \`((y_hat - y) ** 2).mean()\` 时，$\\hat y - y$ 一共有多少个元素？先预测并锁定，再到实验里切换 $y$ 的形状验证，最后选出解释。`,
      predict: { label: "ŷ − y 的元素个数", answer, abs: 0, unit: "个" },
      experiment: { kind: "broadcast", aName: "ŷ", bName: "y", a: [N, 1], shapes, target },
      task: `把 $y$ 的形状切换到 ${tuple([N])}，看两者如何对齐。`,
      explanations: [
        {
          text: `两边都是 ${N} 个数，按位置逐个相减`,
          wrong: {
            tag: "broadcast-silent",
            why: `位置对不上：$y$ 补成 ${tuple([1, N])} 后与 ${tuple([N, 1])} 互相扩展，得到 ${N}×${N} 个差。`,
          },
        },
        {
          text: `$y$ 被当成列向量 ${tuple([N, 1])}，结果仍是 ${tuple([N, 1])}`,
          wrong: { tag: "broadcast-left-align", why: `广播从最后一维对齐，${tuple([N])} 相当于 ${tuple([1, N])}，是一行。` },
        },
        {
          text: "形状不同，减法会报错",
          wrong: { tag: "broadcast-rule", why: "每一维要么相等、要么有一方为 1，这里两维都满足，不会报错，所以更难发现。" },
        },
        {
          text: `从最后一维对齐，$y$ 补成 ${tuple([1, N])}；两边大小为 1 的维度都被扩展，结果是 ${tuple([N, N])}`,
        },
      ],
      correct: 3,
      traps: [{ value: N, tag: "broadcast-silent", why: `那是形状一致时的元素个数；这里两边互相扩展，是 ${N} × ${N} = ${answer}。` }],
      explain: `右对齐：${tuple([N, 1])} 与 ${tuple([1, N])}。第 0 维 $y$ 的 1 扩展成 ${N}，第 1 维 $\\hat y$ 的 1 扩展成 ${N}，结果 ${tuple([N, N])}，共 ${answer} 个元素；MSE 在这 ${answer} 个“差”上求平均，不报错但数值错了。改法：\`y.view(-1, 1)\` 或 \`y_hat.squeeze(-1)\`，训练前用 \`assert y_hat.shape == y.shape\` 把关。`,
    };
  },
};

export const PREP: Item[] = [matvec, broadcast, chain, central, lseOrder, sigmoidSteps, lseBug, broadcastPee, flops];
