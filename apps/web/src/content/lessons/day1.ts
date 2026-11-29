import type { Lesson } from "../types";

export const day1: Lesson = {
  id: "day1",
  day: 1,
  c: "l1",
  eyebrow: "DAY 1 · TENSORS",
  title: "张量与神经网络：从矩阵乘法到 Autograd",
  short: "张量与神经网络",
  summary:
    "从一个线性模型出发，手写前向与反向，再交给 Autograd 自动完成；最后把两层 MLP 训练到收敛，并证明手算梯度与 Autograd 逐元素一致。",
  minutes: 240,
  prerequisites: ["矩阵乘法与形状（预备模块）", "导数与链式法则"],
  goals: [
    "理解张量、形状与广播，能预测任意逐元素运算的结果形状。",
    "画出 $L=(wx+b-y)^2$ 的计算图，逐节点写出前向值与反向梯度。",
    "说明 Autograd 如何记录运算、为什么 `.grad` 会累加、为什么每步要 `zero_grad()`。",
    "为两层 MLP 手写反向传播，与 `loss.backward()` 的结果逐元素比较。",
    "写出最小训练循环：前向、损失、清零、反向、更新。",
  ],
  deliverable: "一个可训练的 MLP；手算梯度与 Autograd 一致（最大误差 < 1e−6）。",
  sections: [
    {
      stage: "intuition",
      title: "学习就是“沿着让损失变小的方向挪一点”",
      blocks: [
        {
          kind: "p",
          text: "模型是一个带参数的函数，损失衡量它错了多少。梯度 $\\partial L/\\partial w$ 告诉我们：把 $w$ 增加一点点，损失会增加多少。往梯度的反方向走一小步（学习率 $\\eta$），损失就会下降——前提是步子不要太大。",
        },
        {
          kind: "predict",
          id: "d1-p1",
          question: "$L=(wx+b-y)^2$，当前 $wx+b>y$。为了让 $L$ 变小，$w$ 应该怎么变（设 $x>0$）？",
          options: ["增大", "减小", "不变", "取决于 b"],
          correct: 1,
          explain:
            "$\\partial L/\\partial w = 2(wx+b-y)x > 0$，梯度下降 $w \\leftarrow w-\\eta\\cdot(\\text{正数})$，所以 $w$ 减小。在 Gradient Playground 里拖动 w 验证。",
        },
      ],
    },
    {
      stage: "math",
      title: "计算图与反向传播",
      blocks: [
        {
          kind: "p",
          text: "把 $L$ 拆成基本运算：$u=wx$，$\\hat y=u+b$，$e=\\hat y-y$，$L=e^2$。每一步的局部导数都很简单，反向传播就是从 $L$ 出发，把局部导数**逐段相乘**。",
        },
        {
          kind: "math",
          label: "EQ.1-1",
          tex: "\\frac{\\partial L}{\\partial w}=\\underbrace{2e}_{\\partial L/\\partial e}\\cdot\\underbrace{1}_{\\partial e/\\partial\\hat y}\\cdot\\underbrace{1}_{\\partial\\hat y/\\partial u}\\cdot\\underbrace{x}_{\\partial u/\\partial w},\\qquad \\frac{\\partial L}{\\partial b}=2e",
        },
        {
          kind: "p",
          text: "两层 MLP 用矩阵写：$z_1=xW_1^\\top+b_1$，$h=\\operatorname{ReLU}(z_1)$，$\\hat y=hW_2^\\top+b_2$，$L=\\operatorname{mean}((\\hat y-y)^2)$。",
        },
        {
          kind: "drill",
          id: "d1-mlp",
          type: "derive",
          title: "推导：两层 MLP 的四个梯度",
          prompt:
            "设 $\\delta=\\partial L/\\partial\\hat y=2(\\hat y-y)/n$（$n$ 为元素总数）。写出 $\\partial L/\\partial W_2$、$\\partial L/\\partial b_2$、$\\partial L/\\partial W_1$、$\\partial L/\\partial b_1$，并标出形状。",
          hints: [
            "$\\hat y = hW_2^\\top$ 对 $W_2$ 求导，结果形状必须和 $W_2$ 一样是 $(O, H)$。",
            "梯度沿 batch 维求和：偏置的梯度是 $\\delta$ 沿第 0 维求和。",
            "穿过 ReLU 时乘以指示函数 $\\mathbb 1[z_1>0]$。",
          ],
          answer: [
            {
              kind: "math",
              tex: "\\frac{\\partial L}{\\partial W_2}=\\delta^\\top h\\;(O\\times H),\\quad \\frac{\\partial L}{\\partial b_2}=\\textstyle\\sum_b\\delta_b,\\quad \\delta_1=(\\delta W_2)\\odot\\mathbb 1[z_1>0],\\quad \\frac{\\partial L}{\\partial W_1}=\\delta_1^\\top x,\\quad \\frac{\\partial L}{\\partial b_1}=\\textstyle\\sum_b\\delta_{1,b}",
            },
            { kind: "code", title: "参考：manual_grads", source: { py: "python/src/looplab/mlp.py", region: "manual_backward" } },
          ],
        },
        {
          kind: "note",
          title: "Autograd 做了什么",
          text: "前向时 PyTorch 为每个张量记下“它是由哪个运算、从哪些输入得到的”，形成计算图；`loss.backward()` 沿图逆序应用每个运算的局部导数，把结果**累加**到叶子张量的 `.grad`。累加是有意的：同一个参数被用了几次，梯度就该把几处贡献加起来（Day 5 的参数共享正是靠它）。",
        },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "TinyMLP(d_in = D, d_hidden = H, d_out = O)，batch 为 B。",
          rows: [
            { name: "x", shape: "(B, D)", note: "输入" },
            { name: "fc1.weight / bias", shape: "(H, D) / (H,)", note: "`nn.Linear(D, H)`" },
            { name: "z1, h", shape: "(B, H)", note: "`x @ W1.T + b1`，ReLU 不改形状" },
            { name: "fc2.weight / bias", shape: "(O, H) / (O,)", note: "`nn.Linear(H, O)`" },
            { name: "ŷ", shape: "(B, O)", note: "输出" },
            { name: "δ = ∂L/∂ŷ", shape: "(B, O)", note: "与 ŷ 同形" },
            { name: "∂L/∂W2", shape: "(O, H)", note: "`δ.T @ h`：梯度与参数同形" },
          ],
        },
        {
          kind: "note",
          tone: "warn",
          title: "广播是隐形的循环",
          text: "`x @ W1.T + b1` 中 `b1` 的形状 `(H,)` 被广播成 `(B, H)`。反向时广播的逆操作是**求和**：这就是偏置梯度要沿 batch 维 `sum(0)` 的原因。",
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        { kind: "code", title: "TinyMLP 与最小训练循环", source: { py: "python/src/looplab/mlp.py", region: "mlp" } },
        {
          kind: "p",
          text: "四步缺一不可：前向得到 `loss`，`zero_grad()` 清掉上一步的梯度，`backward()` 算出本步梯度，`step()` 更新参数。漏掉 `zero_grad()` 时梯度会跨步累加，等价于用越来越大的学习率。",
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "先用 Tensor Playground 熟悉形状规则，再在 Gradient Playground 里观察链式法则逐段相乘，最后把学习率调到 $\\eta > 1/(x^2+1)$，看损失如何发散。",
        },
        { kind: "lab", id: "tensor" },
        { kind: "lab", id: "gradient" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "在 `python/exercises/day1_mlp.py` 里完成 `manual_grads`（不能调用 `backward`）和 `train_step`。测试会随机初始化一个 MLP，比较你的四个梯度与 Autograd 的结果。",
        },
        {
          kind: "drill",
          id: "d1-zero",
          type: "explain",
          title: "解释：为什么梯度要累加而不是覆盖",
          prompt: "举一个“同一个参数在一次前向中被使用两次”的例子，说明如果 `.grad` 被覆盖会得到错误结果。",
          hints: ["考虑 $y = w\\cdot(w\\cdot x)$。", "两次使用各贡献一部分梯度。"],
          answer: [
            {
              kind: "p",
              text: "$y=w^2x$，$dy/dw=2wx$。计算图里 $w$ 出现两次，每处的局部梯度都是 $wx$，总梯度是两者之和 $2wx$。如果覆盖，只会得到 $wx$，少了一半。参数共享的循环模型里，同一组核心参数被用 $T$ 次，梯度就是 $T$ 处贡献之和。",
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: {
            text: 'cd python\nuv run pytest exercises -k day1 -q\n# 参考实现自检（同一个对比在 tests/ 中也有）\nuv run python -c "import torch; from looplab.mlp import *; x=torch.randn(8,3); y=torch.randn(8,2); m=TinyMLP(3,16,2); ((m(x)-y)**2).mean().backward(); g=manual_grads(x,y,m); print(max((g[k]-p.grad).abs().max().item() for k,p in m.named_parameters()))"',
          },
        },
        { kind: "p", text: "验收：四个梯度最大绝对误差小于 $10^{-6}$；`fit_mlp` 在 500 步内把一个可学习的映射训练到损失下降 90% 以上。" },
      ],
    },
  ],
  mistakes: [
    {
      myth: "loss.backward() 会自动清空旧梯度。",
      fact: "梯度会累加到 .grad，必须每步调用 optimizer.zero_grad()（或 model.zero_grad()）。",
    },
    { myth: "偏置的梯度形状是 (B, H)。", fact: "梯度必须与参数同形：偏置 (H,) 的梯度是 batch 方向求和后的 (H,)。" },
    { myth: "ReLU 在 0 处不可导，所以不能用梯度下降。", fact: "实现中把 0 处的导数取为 0（次梯度），实践中几乎不会恰好落在 0。" },
  ],
  criteria: [
    { id: "graph", text: "能画出单样本线性回归的计算图，并逐节点写出梯度。" },
    { id: "mlp", text: "手写两层 MLP 的四个梯度，与 Autograd 一致。" },
    { id: "loop", text: "不看笔记写出训练循环五步，并解释 zero_grad 的必要性。" },
    { id: "lr", text: "能解释学习率过大时损失为什么发散。" },
  ],
  exercise: {
    file: "python/exercises/day1_mlp.py",
    test: "python/exercises/tests/test_day1.py",
    command: "uv run pytest exercises -k day1",
  },
  references: ["pytorch-autograd", "karpathy-gpt"],
};
