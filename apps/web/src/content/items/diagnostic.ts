import type { ChoiceItem } from "./types";

/**
 * 首页预备诊断：6 个主题，每个主题一道主题题（main）和一道更基础的追问题（probe），共 12 题。
 * 主题题答错时才追问，用来分清“没学过”和“粗心或细节没吃透”。
 * 每个错误选项都有专属反馈与误区标签；lesson 是答错时建议先读的课程。
 */
const ITEMS: ChoiceItem[] = [
  {
    kind: "choice",
    id: "diag-matdim",
    lesson: "prep",
    level: 1,
    topic: "矩阵维度",
    question: "$A$ 的形状是 $(2, 3)$，$B$ 的形状是 $(3, 4)$。$A B$ 的形状是什么？",
    options: [
      { text: "$(2, 4)$" },
      { text: "$(3, 3)$", wrong: { tag: "matmul-shape", why: "$(3, 3)$ 是把两个 3 当成了结果的行与列；3 是内维，乘完就相消了。" } },
      { text: "$(2, 3)$", wrong: { tag: "matmul-shape", why: "结果不会保留 $A$ 的形状：列数来自 $B$ 的 4。" } },
      { text: "无法相乘", wrong: { tag: "matmul-shape", why: "相乘只要求 $A$ 的列数等于 $B$ 的行数，这里都是 3，两个矩阵形状不必相同。" } },
    ],
    correct: 0,
    hints: ["矩阵乘法要求左边的列数等于右边的行数。", "结果的行数来自 $A$，列数来自 $B$。"],
    explain: "内维 3 = 3 可以相乘，结果取外维：$(2, 4)$。每个元素是 3 项乘积之和。",
  },
  {
    kind: "choice",
    id: "diag-broadcast",
    lesson: "day1",
    level: 2,
    topic: "广播",
    question: "PyTorch 中形状 $(4, 1)$ 的张量加上形状 $(3,)$ 的张量，结果形状是？",
    options: [
      { text: "报错", wrong: { tag: "broadcast-rule", why: "形状不同也能相加：从最后一维对齐，1 可以扩展，缺失的维度视为 1。" } },
      { text: "$(4, 3)$" },
      { text: "$(4, 1)$", wrong: { tag: "broadcast-rule", why: "结果不会保持左边的形状：大小为 1 的那一维被扩展成 3。" } },
      { text: "$(3, 4)$", wrong: { tag: "broadcast-rule", why: "广播从最后一维开始对齐，$(3,)$ 对齐的是第二维，所以 3 在后面。" } },
    ],
    correct: 1,
    hints: ["从最后一维开始对齐：$(4, 1)$ 与 $(\\;\\cdot\\;, 3)$。", "缺失的维度视为 1；为 1 的维度会被扩展。"],
    explain: "$(3,)$ 视为 $(1, 3)$；两维分别是 4 与 1、1 与 3，都能广播，结果 $(4, 3)$。",
  },
  {
    kind: "choice",
    id: "diag-softmax",
    lesson: "day2",
    level: 1,
    topic: "Softmax",
    question: "logits 为 $[1, 1, 1]$ 时，Softmax 的输出是？",
    options: [
      { text: "$[1, 1, 1]$", wrong: { tag: "softmax-normalize", why: "Softmax 的输出之和必须是 1；三个相同的指数各占三分之一。" } },
      { text: "$[1/3, 1/3, 1/3]$" },
      { text: "$[0, 0, 1]$", wrong: { tag: "softmax-argmax", why: "这是 one-hot，三个 logits 相同，没有哪一项更大，不会偏向最后一个。" } },
      { text: "取决于温度以外的参数", wrong: { tag: "softmax-shift", why: "Softmax 只依赖 logits 之间的差；这里差全为 0，结果唯一。" } },
    ],
    correct: 1,
    hints: ["Softmax 是 $e^{z_i} / \\sum_j e^{z_j}$。", "三个指数相同，各占总和的几分之几？"],
    explain: "相同的 logits 得到均匀分布。给所有 logits 加同一个常数也不改变结果，这是稳定实现减去最大值的依据。",
  },
  {
    kind: "choice",
    id: "diag-deriv",
    lesson: "day1",
    level: 2,
    topic: "求导与链式法则",
    question: "$L = (wx - y)^2$，$\\partial L / \\partial w$ 等于？",
    options: [
      {
        text: "$2(wx - y)$",
        wrong: { tag: "chain-rule-missing", why: "这是 $\\partial L/\\partial e$；还要乘内层导数 $\\partial e/\\partial w = x$。" },
      },
      { text: "$2(wx - y)\\,x$" },
      { text: "$(wx - y)\\,x$", wrong: { tag: "power-rule", why: "链式法则用对了，但平方求导的系数 2 丢了。" } },
      { text: "$2wx$", wrong: { tag: "chain-rule-missing", why: "只对 $w$ 那一项求导，丢了 $-y$ 和内层导数 $x$。" } },
    ],
    correct: 1,
    hints: ["令 $e = wx - y$，先求 $\\partial L / \\partial e$。", "再乘以 $\\partial e / \\partial w$。"],
    explain: "$\\partial L/\\partial e = 2e$，$\\partial e/\\partial w = x$，相乘得 $2(wx - y)x$。",
  },
  {
    kind: "choice",
    id: "diag-topk",
    lesson: "day4",
    level: 2,
    topic: "Top-K",
    question: "概率 $p = [0.1, 0.5, 0.3, 0.1]$，取 Top-2 后重新归一化，专家 1 的权重是？",
    options: [
      { text: "0.5", wrong: { tag: "topk-renorm", why: "0.5 是归一化之前的概率；题目要求在选中的两项之间重新归一化。" } },
      { text: "0.625" },
      { text: "0.8", wrong: { tag: "topk-renorm", why: "0.8 是被选中两项的概率之和，是归一化时的分母。" } },
      { text: "1.0", wrong: { tag: "topk-renorm", why: "1.0 是 Top-1 的结果；Top-2 有两个专家分享权重。" } },
    ],
    correct: 1,
    hints: ["Top-2 选出的是哪两个下标？", "重新归一化：被选中的概率除以它们的和。"],
    explain: "选中下标 1（0.5）和 2（0.3），和为 0.8；专家 1 的权重 $0.5 / 0.8 = 0.625$。",
  },
  {
    kind: "choice",
    id: "diag-share",
    lesson: "day5",
    level: 2,
    topic: "Python 类与参数共享",
    question: "下面的模块有多少个可训练参数？",
    code: "class M(nn.Module):\n    def __init__(self):\n        super().__init__()\n        lin = nn.Linear(4, 4, bias=False)\n        self.layers = nn.ModuleList([lin, lin, lin])",
    options: [
      { text: "16" },
      {
        text: "48",
        wrong: { tag: "loop-params-times-t", why: "三个位置是同一个对象，`parameters()` 只登记一次；48 把共享模块按使用次数算了三遍。" },
      },
      {
        text: "64",
        wrong: { tag: "param-registration", why: "局部变量 `lin` 本身不会额外登记一份参数，只有放进 ModuleList 的那一个对象被注册。" },
      },
      { text: "0", wrong: { tag: "param-registration", why: "`lin` 虽然是局部变量，但放进 `self.layers` 后就被注册了。" } },
    ],
    correct: 0,
    hints: ["`ModuleList` 里放的是同一个对象三次，还是三个不同的对象？", "`model.parameters()` 会对同一个 Parameter 去重。"],
    explain: "三个位置引用同一个 `nn.Linear`，参数只有一份 $4 \\times 4 = 16$。前向时它被调用三次，反向时三次的梯度累加到同一个 `.grad`。",
  },
  {
    kind: "choice",
    id: "diag-prob",
    lesson: "day2",
    level: 2,
    topic: "条件概率",
    question: "语言模型把句子的概率写成 $p(x_1,\\dots,x_N)=\\prod_t p(x_t\\mid x_{<t})$。这一步用到了什么？",
    options: [
      {
        text: "独立性假设",
        wrong: { tag: "chain-rule-prob", why: "独立时会写成 $\\prod_t p(x_t)$；这里每一项都条件在前文上，没有假设独立。" },
      },
      { text: "概率的链式法则（无需任何假设）" },
      { text: "贝叶斯定理", wrong: { tag: "chain-rule-prob", why: "贝叶斯定理用来反转条件方向；这里只是逐步加入条件，是链式法则。" } },
      { text: "马尔可夫假设", wrong: { tag: "markov-vs-chain", why: "马尔可夫假设会把 $x_{<t}$ 截断成 $x_{t-1}$；这里保留了全部前文。" } },
    ],
    correct: 1,
    hints: ["$p(a, b) = p(a)\\,p(b \\mid a)$ 需要假设吗？", "Bigram 才额外假设只依赖前一个 token。"],
    explain: "这是概率链式法则，对任何联合分布都成立。Bigram 模型额外做了马尔可夫假设 $p(x_t\\mid x_{<t}) \\approx p(x_t\\mid x_{t-1})$。",
  },
  {
    kind: "choice",
    id: "diag-power",
    lesson: "prep",
    level: 1,
    topic: "幂函数求导",
    question: "$f(x) = x^2$，$f'(3)$ 等于？",
    options: [
      { text: "9", wrong: { tag: "power-rule", why: "9 是函数值 $f(3)$，不是导数。" } },
      { text: "6" },
      { text: "3", wrong: { tag: "power-rule", why: "$(x^2)' = 2x$，系数 2 不能丢。" } },
      { text: "2", wrong: { tag: "power-rule", why: "2 是二阶导数 $f''(x)$；一阶导数还带着 $x$。" } },
    ],
    correct: 1,
    hints: ["$(x^n)' = n x^{n-1}$。", "先求出 $f'(x)$，再代入 $x = 3$。"],
    explain: "$(x^2)' = 2x$，代入得 6。链式法则就是在这个基础上再乘内层导数。",
  },
  {
    kind: "choice",
    id: "diag-lse",
    lesson: "prep",
    level: 2,
    topic: "对数与数值稳定",
    question: "$\\log(e^{1000} + e^{1000})$ 等于多少？",
    options: [
      {
        text: "溢出，结果是无穷大",
        wrong: { tag: "lse-overflow", why: "那是先算 exp 的实现会得到的结果；数学上它是有限值，稳定实现也能算出来。" },
      },
      { text: "2000", wrong: { tag: "log-rule", why: "log 不能拆开加法：$\\log(a + b) \\ne \\log a + \\log b$。" } },
      { text: "$1000 + \\log 2 \\approx 1000.69$" },
      { text: "1000", wrong: { tag: "log-rule", why: "两项相加多了一个因子 2：$\\log(2e^{1000}) = \\log 2 + 1000$。" } },
    ],
    correct: 2,
    hints: ["$e^{1000} + e^{1000} = 2e^{1000}$。", "$\\log(ab) = \\log a + \\log b$。"],
    explain: "$\\log(2e^{1000}) = \\log 2 + 1000$。稳定的 log-sum-exp 先减去最大值 1000，求 $\\log(e^0 + e^0) = \\log 2$，再加回 1000。",
  },
  {
    kind: "choice",
    id: "diag-log-rule",
    lesson: "prep",
    level: 1,
    topic: "对数运算",
    question: "$\\log(ab)$ 等于？（$a, b > 0$）",
    options: [
      {
        text: "$\\log a \\cdot \\log b$",
        wrong: { tag: "log-rule", why: "对数把乘法变成加法，不是乘法：$\\log(1 \\cdot e) = 1$，而 $\\log 1 \\cdot \\log e = 0$。" },
      },
      { text: "$\\log a + \\log b$" },
      { text: "$\\log(a + b)$", wrong: { tag: "log-rule", why: "$\\log(1 \\cdot 1) = 0$，而 $\\log(1 + 1) \\approx 0.69$。" } },
      { text: "$a \\log b$", wrong: { tag: "log-rule", why: "$a \\log b$ 是 $\\log(b^a)$，不是 $\\log(ab)$。" } },
    ],
    correct: 1,
    hints: ["把 $a = e^u$、$b = e^v$ 代进去。", "$e^u e^v = e^{u + v}$。"],
    explain: "$\\log(ab) = \\log a + \\log b$。交叉熵把整句话的概率连乘变成负对数之和，用的就是这一条。",
  },
  {
    kind: "choice",
    id: "diag-joint",
    lesson: "prep",
    level: 1,
    topic: "联合概率",
    question: "$p(a) = 0.5$，$p(b \\mid a) = 0.4$。$p(a, b)$ 等于？",
    options: [
      { text: "0.9", wrong: { tag: "chain-rule-prob", why: "联合概率是相乘，不是相加；概率相加对应的是“或”。" } },
      { text: "0.4", wrong: { tag: "chain-rule-prob", why: "0.4 是 a 已经发生时 b 的概率，还要乘上 a 发生的概率 0.5。" } },
      { text: "0.8", wrong: { tag: "chain-rule-prob", why: "$0.4 / 0.5$ 把条件概率的定义倒过来用了。" } },
      { text: "0.2" },
    ],
    correct: 3,
    hints: ["$p(a, b) = p(a)\\,p(b \\mid a)$。", "两个数相乘。"],
    explain: "$p(a, b) = p(a)\\,p(b \\mid a) = 0.5 \\times 0.4 = 0.2$。语言模型的自回归分解就是把这一步重复 N 次。",
  },
  {
    kind: "choice",
    id: "diag-linear",
    lesson: "day1",
    level: 1,
    topic: "线性层的参数",
    question: "`nn.Linear(4, 3)`（默认带 bias）有多少个可训练参数？",
    options: [
      { text: "12", wrong: { tag: "linear-bias", why: "权重 $3 \\times 4 = 12$ 之外，默认还有 3 个偏置。" } },
      { text: "7", wrong: { tag: "matmul-shape", why: "4 + 3 是输入与输出的个数；权重是一个 $3 \\times 4$ 的矩阵。" } },
      { text: "15" },
      { text: "19", wrong: { tag: "matmul-shape", why: "权重形状是 (out, in) = (3, 4)，不是 $4 \\times 4$。" } },
    ],
    correct: 2,
    hints: ["权重矩阵的形状是 (out, in)。", "bias 的长度等于输出个数。"],
    explain: "权重 $3 \\times 4 = 12$，偏置 3，共 15。PyTorch 的 `nn.Linear` 按 $y = xW^\\top + b$ 计算。",
  },
];

export interface DiagTopic {
  id: string;
  name: string;
  /** 主题题：先做这一道 */
  main: string;
  /** 追问题：主题题答错时才出现，更基础 */
  probe: string;
}

/** 6 个主题，按课程顺序 */
export const DIAG_TOPICS: DiagTopic[] = [
  { id: "shape", name: "形状与广播", main: "diag-broadcast", probe: "diag-matdim" },
  { id: "deriv", name: "求导与链式法则", main: "diag-deriv", probe: "diag-power" },
  { id: "log", name: "对数与数值稳定", main: "diag-lse", probe: "diag-log-rule" },
  { id: "prob", name: "概率分解", main: "diag-prob", probe: "diag-joint" },
  { id: "softmax", name: "Softmax 与路由", main: "diag-topk", probe: "diag-softmax" },
  { id: "params", name: "参数与共享", main: "diag-share", probe: "diag-linear" },
];

const BY_ID = new Map(ITEMS.map((it) => [it.id, it]));
/** 诊断的 12 道题，按主题顺序排列（主题题在前，追问题紧随其后） */
export const DIAGNOSTIC: ChoiceItem[] = DIAG_TOPICS.flatMap((t) => [BY_ID.get(t.main)!, BY_ID.get(t.probe)!]);

/** 一道题的作答情况：null 表示还没答；first 是第一次作答是否答对 */
export type FirstResult = (id: string) => { first: boolean } | null;

export interface DiagStep {
  id: string;
  topic: DiagTopic;
  role: "main" | "probe";
}

/**
 * 实际出题顺序：每个主题先出主题题；它第一次作答答错时，紧接着追问更基础的一题。
 * 追问题已经作答过（例如旧版本迁移来的记录）时也保留在序列里，方便回看。
 */
export function diagnosticSequence(result: FirstResult): DiagStep[] {
  return DIAG_TOPICS.flatMap((t) => {
    const steps: DiagStep[] = [{ id: t.main, topic: t, role: "main" }];
    const main = result(t.main);
    if ((main && !main.first) || result(t.probe)) steps.push({ id: t.probe, topic: t, role: "probe" });
    return steps;
  });
}

export type TopicVerdict = "open" | "mastered" | "pending" | "slip" | "gap";
export const TOPIC_VERDICT_NAME: Record<TopicVerdict, string> = {
  open: "未作答",
  mastered: "掌握",
  pending: "待追问",
  slip: "基础会，细节没吃透",
  gap: "基础没学过",
};

/**
 * 每个主题的结论：主题题第一次就答对 → 掌握；答错但追问题答对 → 基础会、细节或粗心；
 * 两道都错 → 基础没学过；主题题答错、追问题还没答 → 待追问。
 */
export function topicVerdict(t: DiagTopic, result: FirstResult): TopicVerdict {
  const main = result(t.main);
  if (!main) return "open";
  if (main.first) return "mastered";
  const probe = result(t.probe);
  if (!probe) return "pending";
  return probe.first ? "slip" : "gap";
}
