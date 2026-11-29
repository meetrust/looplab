import type { Lesson } from "../types";

export const prep: Lesson = {
  id: "prep",
  day: 0,
  c: "l0",
  optional: true,
  eyebrow: "PREP · 预备模块",
  title: "预备：线性代数、微积分与概率速查",
  short: "预备模块",
  summary:
    "给诊断题没有全对的同学：用两个小时把矩阵形状、求导与链式法则、概率与对数这三件工具补到够用的程度。每一节只讲后面七天会用到的部分。",
  minutes: 120,
  prerequisites: ["会写 Python 函数与类", "高中代数"],
  goals: [
    "看到 $AB$ 就能先写出形状，判断能否相乘。",
    "会对 $f(g(x))$ 用链式法则求导，并能用数值差分验证。",
    "理解条件概率、对数与 $\\log\\sum\\exp$ 的基本性质。",
  ],
  deliverable: "能独立完成首页预备诊断的全部题目，并通过 `exercises/day0_basics.py` 的测试。",
  sections: [
    {
      stage: "intuition",
      title: "为什么先补这三件工具",
      blocks: [
        {
          kind: "p",
          text: "Transformer 的每一行代码都在做三件事之一：**矩阵乘法**（把向量投影到另一个空间）、**求导**（让损失告诉参数往哪边走）、**概率**（把分数变成下一个 token 的分布）。形状错了程序会报错，导数错了模型学不会，概率错了损失没有意义。",
        },
        {
          kind: "predict",
          id: "p0-p1",
          question: "向量 $x$ 形状为 $(3,)$，矩阵 $W$ 形状为 $(4, 3)$。哪一个表达式合法？",
          options: ["$x W$", "$W x$", "$x W^\\top W$ 以外都不合法", "都不合法"],
          correct: 1,
          explain: "$W x$ 的内维是 3 = 3，结果形状 $(4,)$。PyTorch 的 `nn.Linear` 正是按 $y = x W^\\top$ 实现的，权重形状写成 (out, in)。",
        },
      ],
    },
    {
      stage: "math",
      title: "三条最常用的规则",
      blocks: [
        {
          kind: "math",
          label: "矩阵乘法",
          tex: "C = AB,\\quad A\\in\\mathbb R^{m\\times n},\\;B\\in\\mathbb R^{n\\times p}\\;\\Rightarrow\\;C\\in\\mathbb R^{m\\times p},\\quad C_{ij}=\\sum_{k=1}^{n}A_{ik}B_{kj}",
        },
        {
          kind: "math",
          label: "链式法则",
          tex: "\\frac{d}{dx}f(g(x)) = f'(g(x))\\,g'(x),\\qquad \\frac{\\partial L}{\\partial w} = \\frac{\\partial L}{\\partial u}\\cdot\\frac{\\partial u}{\\partial w}",
        },
        {
          kind: "math",
          label: "对数与概率",
          tex: "\\log(ab)=\\log a+\\log b,\\qquad p(a,b)=p(a)\\,p(b\\mid a),\\qquad \\log\\sum_j e^{z_j}=m+\\log\\sum_j e^{z_j-m}",
        },
        {
          kind: "drill",
          id: "p0-deriv",
          type: "derive",
          title: "推导：$\\sigma(x)=1/(1+e^{-x})$ 的导数",
          prompt: "证明 $\\sigma'(x)=\\sigma(x)(1-\\sigma(x))$。这个结果在 Day 5 的门控里会用到。",
          hints: ["把 $\\sigma(x)$ 写成 $(1+e^{-x})^{-1}$，用链式法则。", "导数是 $e^{-x}/(1+e^{-x})^2$，再拆成两个因子。"],
          answer: [
            {
              kind: "math",
              tex: "\\sigma'(x)=\\frac{e^{-x}}{(1+e^{-x})^2}=\\frac{1}{1+e^{-x}}\\cdot\\frac{e^{-x}}{1+e^{-x}}=\\sigma(x)\\,(1-\\sigma(x))",
            },
            { kind: "p", text: "当 $\\sigma(x)$ 接近 0 或 1 时导数接近 0：门控饱和后梯度很小，这是 Day 5 讨论门控稳定性的出发点。" },
          ],
        },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "本课程统一使用的符号",
          rows: [
            { name: "B", shape: "batch", note: "一次并行处理的序列数" },
            { name: "N", shape: "序列长度", note: "上下文中的 token 数" },
            { name: "d", shape: "隐藏维度", note: "每个 token 的向量长度" },
            { name: "V", shape: "词表大小", note: "可能的 token 种类数" },
            { name: "E / k", shape: "专家数 / 激活数", note: "MoE 中每个 token 选 k 个专家" },
            { name: "T", shape: "循环轮数", note: "Loop Core 重复执行的次数" },
          ],
        },
        {
          kind: "note",
          title: "两种写法",
          text: "公式默认列向量（$W h$），代码默认行向量批量（`x @ W.T`，形状 `(B, N, d)`）。两者等价，只差一次转置；看到公式时先问自己“这里是行还是列”。",
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "code",
          lang: "python",
          title: "在 Python 里检查形状与导数",
          source: {
            text: "import torch\n\nA = torch.randn(2, 3)\nB = torch.randn(3, 4)\nprint((A @ B).shape)        # torch.Size([2, 4])\n\nx = torch.tensor(0.3, requires_grad=True)\ny = torch.sigmoid(x)\ny.backward()\nprint(x.grad, y * (1 - y))   # 两者相等",
          },
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        { kind: "p", text: "在 Tensor Playground 里故意制造一次“内维不匹配”，读懂错误信息；再试试 $(3, 1) + (1, 4)$ 的广播。" },
        { kind: "lab", id: "tensor" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "`python/exercises/day0_basics.py` 有三个小函数：`matmul_shape`（只算形状，不算数值）、`numeric_grad`（中心差分）、`log_sum_exp`（稳定实现）。",
        },
        {
          kind: "drill",
          id: "p0-lse",
          type: "implement",
          title: "实现：稳定的 log-sum-exp",
          prompt: "写出 `log_sum_exp(z)`，要求输入 `[1000, 1000]` 时返回 $1000+\\log 2$ 而不是 `inf`。",
          hints: ["先取最大值 $m$。", "$\\log\\sum e^{z_j} = m + \\log\\sum e^{z_j-m}$。"],
          answer: [
            {
              kind: "code",
              source: { text: "def log_sum_exp(z):\n    m = max(z)\n    return m + math.log(sum(math.exp(v - m) for v in z))" },
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        { kind: "code", lang: "bash", title: "运行", source: { text: "cd python\nuv run pytest exercises -k day0 -q" } },
        {
          kind: "p",
          text: "测试会检查：形状函数对不兼容输入抛出 `ValueError`；数值梯度与解析梯度在 $10^{-5}$ 以内一致；`log_sum_exp([1000, 1000])` 是有限值。",
        },
      ],
    },
  ],
  mistakes: [
    { myth: "矩阵乘法满足交换律，AB 和 BA 只是写法不同。", fact: "形状上 BA 往往根本不合法；即使都合法，结果一般也不相等。" },
    {
      myth: "数值差分可以替代解析梯度。",
      fact: "差分只用来检查：它需要对每个参数各做两次前向，在百万参数的模型上不可行，而且有截断与舍入误差。",
    },
    { myth: "log 和 exp 可以随便交换顺序计算。", fact: "先 exp 再 log 会在大数时上溢；用 logsumexp 的稳定形式。" },
  ],
  criteria: [
    { id: "shape", text: "看到任意矩阵乘法表达式能立即写出结果形状或指出不合法。" },
    { id: "chain", text: "能用链式法则求复合函数导数，并用中心差分验证。" },
    { id: "lse", text: "能解释并实现稳定的 log-sum-exp。" },
  ],
  exercise: {
    file: "python/exercises/day0_basics.py",
    test: "python/exercises/tests/test_day0.py",
    command: "uv run pytest exercises -k day0",
  },
  references: ["pytorch-autograd"],
};
