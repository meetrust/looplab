import { gradAfterBackwards } from "@looplab/core";
import type { BugItem, ChoiceItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem } from "../types";
import { dec, fmt, params, pick, tex, tuple } from "./util";

/** Day 1 · 张量与神经网络。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const zeroGrad: ChoiceItem = {
  kind: "choice",
  id: "d1-zero-grad",
  lesson: "day1",
  level: 1,
  topic: "梯度清零",
  question: "训练循环里漏掉了 `optimizer.zero_grad()`，其余照常。会发生什么？",
  options: [
    { text: "`.grad` 被新梯度覆盖，训练不受影响", wrong: { tag: "zero-grad", why: "`backward()` 把梯度加到 `.grad` 上，不会覆盖。" } },
    { text: "PyTorch 报错，提示梯度没有清零", wrong: { tag: "zero-grad", why: "不会报错：累加是合法行为，参数共享正需要它。" } },
    { text: "每一步的 `.grad` 是之前所有步梯度之和，更新会越来越大" },
    { text: "参数不再更新", wrong: { tag: "zero-grad", why: "`step()` 照常用 `.grad` 更新参数，只是用的是累加后的梯度。" } },
  ],
  correct: 2,
  hints: ["`backward()` 对已有的 `.grad` 做的是赋值还是加法？", "同一个参数在一次前向里被用了两次，梯度应该怎样合并？"],
  explain:
    "`backward()` 把本步梯度**加**到 `.grad` 上。不清零时第 t 步用的是前 t 步梯度之和，相当于学习率越来越大。累加本身是有意的：参数共享时各处贡献正是这样合并的。",
};

const biasShape: ShapeItem = {
  kind: "shape",
  id: "d1-bias-shape",
  lesson: "day1",
  level: 1,
  topic: "偏置梯度的形状",
  hints: ["梯度总是与对应的参数同形。", "前向时 $b_1$ 被广播到 batch 的每一行，反向时这些行要合并起来。"],
  variant(seed) {
    const [B, D, H] = params(
      seed,
      [32, 4, 16],
      (r) => [pick(r, [8, 16, 32, 64]), pick(r, [2, 3, 4, 6, 10]), pick(r, [16, 24, 48, 64])],
      ([b, _d, h]) => b !== h,
    );
    return {
      question: `输入 $x$ 的形状是 ${tuple([B, D])}，第一层 $z_1 = xW_1^\\top + b_1$，$W_1$ 的形状是 ${tuple([H, D])}。$\\partial L/\\partial b_1$ 的形状是？`,
      answer: [H],
      traps: [
        {
          shape: [B, H],
          tag: "broadcast-grad-sum",
          why: `保留了 batch 维：$b_1$ 的形状是 ${tuple([H])}，它的梯度必须同形，要沿 batch 维求和。`,
        },
        { shape: [H, D], tag: "broadcast-grad-sum", why: `这是 $W_1$ 的梯度形状；$b_1$ 只有 ${H} 个参数。` },
      ],
      explain: `$b_1$ 的形状是 ${tuple([H])}，前向时被广播成 ${tuple([B, H])}。广播的反向是求和：$\\partial L/\\partial b_1 = \\sum_b \\delta_{1,b}$，形状 ${tuple([H])}。`,
    };
  },
};

const linregGrad: NumericItem = {
  kind: "numeric",
  id: "d1-linreg-grad",
  lesson: "day1",
  level: 2,
  topic: "单样本梯度",
  hints: ["先算误差 $e = wx + b - y$。", "$\\partial L/\\partial w = 2e\\cdot x$，$\\partial L/\\partial b = 2e$。"],
  variant(seed) {
    const [w, x, b, y] = params(
      seed,
      [2, 3, 1, 4],
      (r) => [pick(r, [-2, -1, 1, 2, 3]), pick(r, [-3, 3, 4, 5]), pick(r, [-2, -1, 0, 1, 2]), pick(r, [-3, 0, 2, 4, 6])],
      ([w, x, b, y]) => w * x + b - y !== 0,
    );
    const e = w * x + b - y;
    return {
      question: `$L = (wx + b - y)^2$，当前 $w = ${w}$、$x = ${x}$、$b = ${b}$、$y = ${y}$。求两个梯度。`,
      fields: [
        { id: "w", label: "∂L/∂w", answer: 2 * e * x, integer: true, signed: true },
        { id: "b", label: "∂L/∂b", answer: 2 * e, integer: true, signed: true },
      ],
      traps: [
        { field: "w", value: e * x, tag: "power-rule", why: "平方求导要乘 2：$\\partial L/\\partial e = 2e$。" },
        { field: "w", value: 2 * e, tag: "chain-rule-missing", why: `漏乘了 $\\partial(wx)/\\partial w = x = ${x}$。` },
        { field: "b", value: e, tag: "power-rule", why: "平方求导要乘 2：$\\partial L/\\partial b = 2e$。" },
      ],
      explain: `$e = ${w}\\times${x} + ${b} - ${y} = ${e}$。$\\partial L/\\partial w = 2e\\cdot x = ${2 * e * x}$，$\\partial L/\\partial b = 2e = ${2 * e}$。`,
    };
  },
};

const backpropOrder: OrderItem = {
  kind: "order",
  id: "d1-backprop-order",
  lesson: "day1",
  level: 2,
  topic: "反向传播的顺序",
  question: "计算图是 $u = wx$、$\\hat y = u + b$、$e = \\hat y - y$、$L = e^2$。反向传播依次算出下面四个量，排出它们的计算顺序。",
  cards: [
    { id: "de", text: "$\\partial L/\\partial e = 2e$" },
    { id: "dyhat", text: "$\\partial L/\\partial \\hat y = \\partial L/\\partial e \\cdot 1$" },
    { id: "du", text: "$\\partial L/\\partial u = \\partial L/\\partial \\hat y \\cdot 1$" },
    { id: "dw", text: "$\\partial L/\\partial w = \\partial L/\\partial u \\cdot x$" },
  ],
  traps: [
    {
      first: "dw",
      second: "de",
      tag: "backprop-order",
      why: "算 $\\partial L/\\partial w$ 要用到上游的 $\\partial L/\\partial u$，它还没算出来。",
    },
  ],
  hints: ["反向传播从哪个节点出发？", "每个量都要用到它右边（更靠近 $L$）那个量。"],
  explain: "从 $L$ 出发逆着计算图走：先 $\\partial L/\\partial e$，再逐段乘局部导数，最后到参数 $w$。这就是“局部导数逐段相乘”。",
};

const lrDiverge: NumericItem = {
  kind: "numeric",
  id: "d1-lr-diverge",
  lesson: "day1",
  level: 3,
  topic: "学习率与发散",
  hints: [
    "一步更新后 $w' = w - \\eta\\cdot 2ex$、$b' = b - \\eta\\cdot 2e$，代入新误差 $e' = w'x + b' - y$。",
    "$e' = e\\,[1 - 2\\eta(x^2 + 1)]$；系数的绝对值大于 1 时误差越来越大。",
  ],
  variant(seed) {
    const [x, eta] = params(
      seed,
      [2, 0.05],
      (r) => [pick(r, [0.5, 1, 2, 3]), pick(r, [0.02, 0.05, 0.1, 0.2])],
      ([x, eta]) => Math.abs(Math.abs(1 - 2 * eta * (x * x + 1)) - 1) > 1e-9 && x !== 1,
    );
    const factor = 1 - 2 * eta * (x * x + 1);
    const crit = 1 / (x * x + 1);
    return {
      question: `单样本 $L = (wx + b - y)^2$，用学习率 $\\eta$ 同时更新 $w$ 和 $b$。$x = ${x}$、$\\eta = ${eta}$ 时，一步之后误差 $e = wx + b - y$ 变成原来的多少倍？学习率超过多少时训练会发散？`,
      fields: [
        { id: "factor", label: "误差的倍数", answer: factor, abs: 1e-9, signed: true },
        { id: "crit", label: "临界学习率", answer: crit },
      ],
      traps: [
        {
          field: "factor",
          value: 1 - 2 * eta * x * x,
          tag: "lr-diverge",
          why: "只算了 $w$ 的更新；$b$ 同时也在更新，系数里还有 $+1$：$1 - 2\\eta(x^2+1)$。",
        },
        { field: "factor", value: 1 - eta * (x * x + 1), tag: "power-rule", why: "梯度里平方带来的系数 2 丢了。" },
        { field: "crit", value: 1 / (x * x), tag: "lr-diverge", why: "只看 $w$ 的梯度得到 $1/x^2$；同时更新 $b$ 时上限是 $1/(x^2+1)$。" },
        {
          field: "crit",
          value: 2 / (x * x + 1),
          tag: "lr-diverge",
          why: "系数是 $1 - 2\\eta(x^2+1)$，它小于 $-1$ 的条件是 $\\eta > 1/(x^2+1)$，不是 $2/(x^2+1)$。",
        },
      ],
      explain: `$e' = e - \\eta\\,(2ex\\cdot x + 2e\\cdot 1) = e\\,[1 - 2\\eta(x^2+1)]$。代入得倍数 ${dec(factor, 4)}。$|1 - 2\\eta(x^2+1)| > 1$ 当且仅当 $\\eta > 1/(x^2+1) = ${dec(crit, 4)}$，这就是 Gradient Playground 里损失开始发散的位置。`,
    };
  },
};

const mlpBug: BugItem = {
  kind: "bug",
  id: "d1-mlp-bug",
  lesson: "day1",
  level: 3,
  topic: "手写反向传播",
  question:
    "下面是两层 MLP 手写反向传播的一部分（$L = \\operatorname{mean}((\\hat y - y)^2)$，`h = relu(z1)`）。与 Autograd 对比时有一个梯度不一致。点出错的那一行，再选改法。",
  lines: [
    "delta = 2 * (y_hat - y) / y.numel()   # (B, O)",
    "gW2 = delta.T @ h                     # (O, H)",
    "d1 = (delta @ W2) * (z1 > 0)          # (B, H)",
    "gb1 = d1.mean(0)                      # (H,)",
  ],
  bugLine: 3,
  lineNotes: [
    "第 1 行正确：损失对全部 $B\\cdot O$ 个元素取平均，所以除以 `y.numel()`。",
    "第 2 行正确：$\\delta^\\top h$，形状 (O, H) 与 $W_2$ 相同。",
    "第 3 行正确：$\\delta W_2$ 再乘 ReLU 的导数 $\\mathbb 1[z_1 > 0]$。",
    "",
  ],
  fixes: [
    {
      text: "`gb1 = d1`",
      wrong: { tag: "broadcast-grad-sum", why: "形状 (B, H) 与参数 $b_1$ 的 (H,) 不同；梯度必须与参数同形。" },
    },
    {
      text: "`gb1 = d1.sum(1)`",
      wrong: { tag: "broadcast-grad-sum", why: "沿隐藏维求和得到 (B,)；偏置的梯度要沿 batch 维求和。" },
    },
    { text: "`gb1 = d1.sum(0)`" },
  ],
  correctFix: 2,
  hints: ["前向时 $b_1$ 被广播到了每个样本上；广播的反向是什么运算？", "损失里的平均已经体现在第 1 行的 `delta` 里了。"],
  explain:
    "$b_1$ 被广播到 batch 的每一行，反向时各行的贡献要**求和**：`d1.sum(0)`。再取平均等于把梯度多除了一次 B。第 2 行与第 3 行都是矩阵乘法，求和已经包含在乘法里。",
};

const mlpParams: NumericItem = {
  kind: "numeric",
  id: "d1-mlp-params",
  lesson: "day1",
  level: 4,
  topic: "参数与梯度的规模",
  hints: ["两层各有权重和偏置：$W_1$ 是 $H\\times D$，$W_2$ 是 $O\\times H$。", "每个参数恰有一个梯度，与 batch 大小无关。"],
  variant(seed) {
    const [D, H, O, B] = params(seed, [4, 32, 2, 16], (r) => [
      pick(r, [2, 4, 8]),
      pick(r, [16, 32, 64]),
      pick(r, [1, 2, 3]),
      pick(r, [8, 16, 32]),
    ]);
    const P = H * D + H + O * H + O;
    return {
      question: `两层 MLP：输入 ${D} 维、隐藏层 ${H}、输出 ${O}，两层都带偏置。它有多少个参数？用 batch = ${B} 做一次 \`backward()\` 后，所有参数的 \`.grad\` 一共有多少个元素？`,
      fields: [
        { id: "params", label: "参数量", answer: P, integer: true },
        { id: "grads", label: ".grad 元素总数", answer: P, integer: true },
      ],
      traps: [
        { field: "grads", value: B * P, tag: "broadcast-grad-sum", why: "梯度与参数同形，batch 方向在反向传播中已经求和合并。" },
        {
          field: "grads",
          value: H * D + B * H + O * H + B * O,
          tag: "broadcast-grad-sum",
          why: "偏置的梯度保留了 batch 维；它要沿 batch 求和，形状与偏置相同。",
        },
      ],
      explain: `参数 $HD + H + OH + O = ${H * D} + ${H} + ${O * H} + ${O} = ${tex(P)}$。每个参数恰有一个梯度，\`.grad\` 元素总数也是 ${fmt(P)}，与 batch = ${B} 无关。`,
    };
  },
};

const gradStep: ChoiceItem = {
  kind: "choice",
  id: "d1-p1",
  lesson: "day1",
  level: 2,
  topic: "梯度下降的方向",
  question: "$L=(wx+b-y)^2$，当前 $wx+b>y$。为了让 $L$ 变小，$w$ 应该怎么变（设 $x>0$）？",
  options: [
    { text: "增大", wrong: { tag: "gradient-sign", why: "$\\partial L/\\partial w > 0$，沿梯度方向走会让 $L$ 变大；下降要减去梯度。" } },
    { text: "减小" },
    { text: "不变", wrong: { tag: "gradient-sign", why: "只要 $\\partial L/\\partial w \\ne 0$，一步梯度下降就会改变 $w$。" } },
    { text: "取决于 b", wrong: { tag: "gradient-sign", why: "$b$ 只改变误差的大小；题目已给出误差为正，梯度的符号已经确定。" } },
  ],
  correct: 1,
  hints: ["先写出 $\\partial L/\\partial w$，判断它的符号。", "梯度下降是 $w \\leftarrow w - \\eta\\,\\partial L/\\partial w$。"],
  explain:
    "$\\partial L/\\partial w = 2(wx+b-y)x > 0$，梯度下降 $w \\leftarrow w-\\eta\\cdot(\\text{正数})$，所以 $w$ 减小。在 Gradient Playground 里拖动 w 验证。",
};

const accumPee: PeeItem = {
  kind: "pee",
  id: "d1-accum-pee",
  lesson: "day1",
  level: 3,
  topic: "忘了 zero_grad 的梯度累加",
  hints: [
    "先算一次 backward 的梯度：$\\partial L/\\partial w = 2(wx + b - y)\\,x$。",
    "参数没变，每次 backward 算出的梯度都一样；再想 `.grad` 是覆盖还是相加。",
  ],
  variant(seed) {
    const [w, x, y, k] = params(
      seed,
      [2, 3, 4, 3],
      (r) => [pick(r, [1, 2, 3]), pick(r, [1, 2, 3]), pick(r, [1, 2, 5, 7]), pick(r, [2, 3, 4])],
      ([w, x, y]) => w * x !== y,
    );
    const grads = gradAfterBackwards({ w, b: 0, x, y }, k, false);
    const g = grads[0]!;
    const answer = grads.at(-1)!;
    return {
      question: `单样本线性回归 $L = (wx + b - y)^2$，$w = ${w}$、$b = 0$、$x = ${x}$、$y = ${y}$。训练循环每一步都重新前向算出 $L$ 并调用 \`L.backward()\`，但忘了 \`optimizer.zero_grad()\`，也还没有调用 \`optimizer.step()\`（参数不变）。连续 ${k} 步之后，\`w.grad\` 是多少？先预测并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: `${k} 步之后的 w.grad`, answer, abs: 0, signed: true },
      experiment: { kind: "grad-accum", w, b: 0, x, y, Ns: [1, 2, 3, 4], target: { calls: k, zeroGrad: false } },
      task: `把 backward 的次数调到 ${k}，并保持“每次之前 zero_grad()”关闭。`,
      explanations: [
        {
          text: "每次 backward 都把新梯度写进 `.grad`，覆盖旧值",
          wrong: { tag: "zero-grad", why: `不会覆盖：\`.grad\` 是累加的，${k} 次之后是 ${k} × ${g}。` },
        },
        {
          text: `backward 把这一次的梯度加进 \`.grad\`；不清零就一直累加，${k} 次是一次的 ${k} 倍`,
        },
        {
          text: "`.grad` 会对多次 backward 自动取平均，所以仍等于一次的梯度",
          wrong: { tag: "grad-average", why: "PyTorch 只做加法，不做平均；要平均得自己把损失除以次数。" },
        },
      ],
      correct: 1,
      traps: [{ value: g, tag: "zero-grad", why: `${g} 是一次 backward 的梯度；没清零的话 ${k} 次累加成 ${answer}。` }],
      explain: `一次 backward：$e = ${w}\\cdot${x} - ${y} = ${w * x - y}$，$\\partial L/\\partial w = 2e\\,x = ${g}$。PyTorch 把每次算出的梯度加进 \`.grad\`，参数又没变，${k} 次之后是 ${k} × ${g} = ${answer}。这正是每步先 \`zero_grad()\` 的原因；反过来，梯度累积训练就是故意不清零、把损失除以累积步数。`,
    };
  },
};

export const DAY1: Item[] = [zeroGrad, biasShape, gradStep, linregGrad, backpropOrder, lrDiverge, mlpBug, accumPee, mlpParams];
