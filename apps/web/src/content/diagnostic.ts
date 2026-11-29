/** 预备知识诊断：覆盖矩阵维度、Softmax、求导、Top-K、Python 类与参数共享。每题分步提示 + 解析。 */
export interface DiagQuestion {
  id: string;
  topic: string;
  question: string;
  options: string[];
  correct: number;
  hints: string[];
  explain: string;
  /** 答错时建议复习的课程 */
  review: string;
  code?: string;
}

export const DIAGNOSTIC: DiagQuestion[] = [
  {
    id: "matdim",
    topic: "矩阵维度",
    review: "prep",
    question: "$A$ 的形状是 $(2, 3)$，$B$ 的形状是 $(3, 4)$。$A B$ 的形状是什么？",
    options: ["$(2, 4)$", "$(3, 3)$", "$(2, 3)$", "无法相乘"],
    correct: 0,
    hints: ["矩阵乘法要求左边的列数等于右边的行数。", "结果的行数来自 $A$，列数来自 $B$。"],
    explain: "内维 3 = 3 可以相乘，结果取外维：$(2, 4)$。每个元素是 3 项乘积之和。",
  },
  {
    id: "broadcast",
    topic: "广播",
    review: "day1",
    question: "PyTorch 中形状 $(4, 1)$ 的张量加上形状 $(3,)$ 的张量，结果形状是？",
    options: ["报错", "$(4, 3)$", "$(4, 1)$", "$(3, 4)$"],
    correct: 1,
    hints: ["从最后一维开始对齐：$(4, 1)$ 与 $(\\;\\cdot\\;, 3)$。", "缺失的维度视为 1；为 1 的维度会被扩展。"],
    explain: "$(3,)$ 视为 $(1, 3)$；两维分别是 4 与 1、1 与 3，都能广播，结果 $(4, 3)$。",
  },
  {
    id: "softmax",
    topic: "Softmax",
    review: "day2",
    question: "logits 为 $[1, 1, 1]$ 时，Softmax 的输出是？",
    options: ["$[1, 1, 1]$", "$[1/3, 1/3, 1/3]$", "$[0, 0, 1]$", "取决于温度以外的参数"],
    correct: 1,
    hints: ["Softmax 是 $e^{z_i} / \\sum_j e^{z_j}$。", "三个指数相同，各占总和的几分之几？"],
    explain: "相同的 logits 得到均匀分布。给所有 logits 加同一个常数也不改变结果，这是稳定实现减去最大值的依据。",
  },
  {
    id: "deriv",
    topic: "求导与链式法则",
    review: "day1",
    question: "$L = (wx - y)^2$，$\\partial L / \\partial w$ 等于？",
    options: ["$2(wx - y)$", "$2(wx - y)\\,x$", "$(wx - y)\\,x$", "$2wx$"],
    correct: 1,
    hints: ["令 $e = wx - y$，先求 $\\partial L / \\partial e$。", "再乘以 $\\partial e / \\partial w$。"],
    explain: "$\\partial L/\\partial e = 2e$，$\\partial e/\\partial w = x$，相乘得 $2(wx - y)x$。",
  },
  {
    id: "topk",
    topic: "Top-K",
    review: "day4",
    question: "概率 $p = [0.1, 0.5, 0.3, 0.1]$，取 Top-2 后重新归一化，专家 1 的权重是？",
    options: ["0.5", "0.625", "0.8", "1.0"],
    correct: 1,
    hints: ["Top-2 选出的是哪两个下标？", "重新归一化：被选中的概率除以它们的和。"],
    explain: "选中下标 1（0.5）和 2（0.3），和为 0.8；专家 1 的权重 $0.5 / 0.8 = 0.625$。",
  },
  {
    id: "share",
    topic: "Python 类与参数共享",
    review: "day5",
    question: "下面的模块有多少个可训练参数？",
    code: "class M(nn.Module):\n    def __init__(self):\n        super().__init__()\n        lin = nn.Linear(4, 4, bias=False)\n        self.layers = nn.ModuleList([lin, lin, lin])",
    options: ["16", "48", "64", "0"],
    correct: 0,
    hints: ["`ModuleList` 里放的是同一个对象三次，还是三个不同的对象？", "`model.parameters()` 会对同一个 Parameter 去重。"],
    explain: "三个位置引用同一个 `nn.Linear`，参数只有一份 $4 \\times 4 = 16$。前向时它被调用三次，反向时三次的梯度累加到同一个 `.grad`。",
  },
  {
    id: "prob",
    topic: "条件概率",
    review: "day2",
    question: "语言模型把句子的概率写成 $p(x_1,\\dots,x_N)=\\prod_t p(x_t\\mid x_{<t})$。这一步用到了什么？",
    options: ["独立性假设", "概率的链式法则（无需任何假设）", "贝叶斯定理", "马尔可夫假设"],
    correct: 1,
    hints: ["$p(a, b) = p(a)\\,p(b \\mid a)$ 需要假设吗？", "Bigram 才额外假设只依赖前一个 token。"],
    explain: "这是概率链式法则，对任何联合分布都成立。Bigram 模型额外做了马尔可夫假设 $p(x_t\\mid x_{<t}) \\approx p(x_t\\mid x_{t-1})$。",
  },
];
