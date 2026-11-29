import type { Lesson } from "../types";

export const day5: Lesson = {
  id: "day5",
  day: 5,
  c: "l7",
  eyebrow: "DAY 5 · LOOP TRANSFORMER",
  title: "Loop Transformer：函数复合、权重共享与门控更新",
  short: "Loop Transformer",
  summary:
    "把同一组 Block 当作一个函数反复作用：有效深度增加，独立参数不变。推导共享参数的梯度为什么是各轮贡献之和，引入逐轮门控控制更新步长，并分清它和动态停止的区别。",
  minutes: 240,
  prerequisites: ["Day 1：梯度累加", "Day 3：Block 结构", "预备模块：sigmoid 的导数"],
  goals: [
    "写出 $\\hat S_{r+1}=R_\\theta(S_r)$、$\\beta_r=\\sigma(w_r^\\top\\operatorname{RMSNorm}(S_r)+b_r)$ 与 $S_{r+1}=S_r+\\beta_r\\odot(\\hat S_{r+1}-S_r)$。",
    "区分共享核心参数 $\\theta$ 与独立逐轮门控参数 $(w_r,b_r)$，并计算各自的参数量。",
    "证明共享参数的梯度等于各轮展开拷贝梯度之和，以标量例子 $d(w^3x)/dw=3w^2x$ 说明。",
    "说明 $\\beta\\equiv0$ 与 $\\beta\\equiv1$ 两个边界，以及门控更新步长不是动态停止。",
    "解释增加轮数不等价于增加独立权重，也不保证质量提升。",
  ],
  deliverable: "Loop Core：验证同一对象被复用、共享梯度正确累加、门控边界正确。",
  sections: [
    {
      stage: "intuition",
      title: "同一个函数，多想几遍",
      blocks: [
        {
          kind: "p",
          text: "普通 Transformer 的第 1 层和第 12 层是不同的函数。循环 Transformer 只有一个（或一组）核心函数 $R_\\theta$，把它作用 $T$ 次：$S_T=R_\\theta(R_\\theta(\\cdots R_\\theta(S_0)))$。好处是用更少的独立参数获得更深的计算；代价是每多一轮，计算和缓存就多一份，而且多算几轮并不保证更好。",
        },
        {
          kind: "p",
          text: "直接迭代可能让状态冲得太远。门控给每一轮一个“步长” $\\beta_r\\in(0,1)$：新状态是旧状态与候选状态的插值，$\\beta$ 越大越相信这一轮的计算。",
        },
        {
          kind: "predict",
          id: "d5-p1",
          question: "核心有 1,000 个参数，每轮门控有 10 个参数。T = 4 时模型总参数是多少？",
          options: ["1,010", "1,040", "4,010", "4,040"],
          correct: 1,
          explain: "核心只计一次：1,000；门控是 4 组独立参数：40。合计 1,040。如果换成 4 个不共享的核心，参数是 4,000 + 40。",
        },
      ],
    },
    {
      stage: "math",
      title: "门控更新与共享梯度",
      blocks: [
        {
          kind: "math",
          label: "EQ.5-1",
          tex: "S_0=P_\\alpha(E[X]),\\qquad \\hat S_{r+1}=R_\\theta(S_r),\\qquad Z=C_\\gamma(S_T)\\,W_{\\text{out}}",
        },
        {
          kind: "math",
          label: "EQ.5-2",
          tex: "\\beta_r=\\sigma\\!\\big(w_r^\\top\\operatorname{RMSNorm}(S_r)+b_r\\big),\\qquad S_{r+1}=S_r+\\beta_r\\odot(\\hat S_{r+1}-S_r)",
        },
        {
          kind: "p",
          text: "$\\beta_r$ 是**逐 token 的标量**（形状 $(B,N,1)$），沿隐藏维度广播；每轮有自己的 $w_r\\in\\mathbb R^d$、$b_r$ 和 RMSNorm 增益，共 $2d+1$ 个参数。$\\beta\\equiv0$ 时 $S_T=S_0$，核心被跳过；$\\beta\\equiv1$ 时 $S_{r+1}=R_\\theta(S_r)$，退化为直接迭代。",
        },
        {
          kind: "drill",
          id: "d5-chain",
          type: "derive",
          title: "推导：$f_w(x)=wx$ 连续作用三次的梯度",
          prompt: "令 $y=f_w(f_w(f_w(x)))=w^3x$。用“三次使用各贡献一份”的方式写出 $dy/dw$，并与直接求导对比。",
          hints: ["把三次使用看成三个不同的变量 $w_1,w_2,w_3$，最后令它们相等。", "$\\partial(w_1w_2w_3x)/\\partial w_1=w_2w_3x$。"],
          answer: [
            {
              kind: "math",
              tex: "\\frac{dy}{dw}=\\underbrace{w_2w_3x}_{\\text{第 1 次}}+\\underbrace{w_1w_3x}_{\\text{第 2 次}}+\\underbrace{w_1w_2x}_{\\text{第 3 次}}\\Big|_{w_i=w}=3w^2x",
            },
            {
              kind: "p",
              text: "这就是 PyTorch 对共享参数的处理方式：计算图里同一个 Parameter 出现三次，`.grad` 把三处贡献相加。测试 `test_shared_gradient_equals_sum_over_unrolled_copies` 用三份独立拷贝验证了这一点。",
            },
          ],
        },
        {
          kind: "drill",
          id: "d5-stop",
          type: "explain",
          title: "解释：门控为什么不是动态停止",
          prompt: "β 很小时这一轮几乎不改变状态，看起来像“停了”。它和 Universal Transformer 的动态停止有什么本质区别？",
          hints: ["T 是否随输入变化？", "β 很小时，这一轮的计算是否被省掉了？"],
          answer: [
            {
              kind: "p",
              text: "门控只改变**更新幅度**，T 轮计算全部照常执行，计算量与 β 无关；动态停止会让不同 token 在不同轮数后**真正停止计算**，T 随输入变化。本项目第一版固定 T，动态停止列为进阶选修。",
            },
          ],
        },
        {
          kind: "note",
          title: "稳定性与 detach",
          text: "梯度要穿过全部 T 轮展开的计算图，不能随意 `detach()` 中间状态——那会切断前几轮核心参数的梯度贡献。轮数增加时梯度路径变长，Pre-Norm 残差与门控插值（$S_r$ 的系数是 $1-\\beta_r$）都有助于保持数值稳定。",
        },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "LoopCore，Core 个共享 Block，T 轮。",
          rows: [
            { name: "S_r", shape: "(B, N, d)", note: "第 r 轮输入状态" },
            { name: "Ŝ_{r+1} = R_θ(S_r)", shape: "(B, N, d)", note: "同一组 Block 对象依次作用" },
            { name: "gates[r].norm(S_r)", shape: "(B, N, d)", note: "第 r 轮自己的 RMSNorm" },
            { name: "gates[r].proj", shape: "weight (1, d)，bias (1,)", note: "$w_r$、$b_r$" },
            { name: "β_r", shape: "(B, N, 1)", note: "sigmoid 后在 (0, 1) 内" },
            { name: "S_{r+1}", shape: "(B, N, d)", note: "β 沿 d 广播" },
          ],
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "code",
          title: "LoopCore（摘自 python/src/looplab/recurrent.py）",
          source: { py: "python/src/looplab/recurrent.py", region: "loop_core" },
        },
        {
          kind: "p",
          text: "`self.core` 只在 `__init__` 中创建一次，`forward` 的循环里每轮调用同一组对象；`self.gates` 是 T 个不同的 `RoundGate`。`model.parameters()` 对共享参数自动去重，所以参数计数不会随 T 重复。",
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "先用固定 β：点“边界 β = 0”，确认轨迹停在 S₀；点“边界 β = 1”，确认实心点与空心点重合。再切到逐轮门控，增大 T，观察共享参数数不变、门控参数线性增长。下方的标量链展示 $3w^2x$ 如何由三份贡献相加得到。",
        },
        { kind: "lab", id: "loop" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "完成 `python/exercises/day5_loop.py` 的 `LoopCore.__init__` 与 `forward`。测试会用前向钩子检查 Block 对象只有 Core 个，比较共享梯度与展开拷贝之和，并检查 β = 0 / 1 两个边界。",
        },
        {
          kind: "drill",
          id: "d5-impl",
          type: "implement",
          title: "实现：一轮门控更新",
          prompt: "已有 `s`（形状 `(B, N, d)`）、本轮候选 `cand` 与本轮门控模块 `gate`。写出更新后的状态。",
          hints: ["`gate(s)` 返回 `(B, N, 1)`。", "插值：`s + beta * (cand - s)`。"],
          answer: [
            {
              kind: "code",
              source: { text: "beta = gate(s)                 # (B, N, 1)，第 r 轮自己的参数\ns = s + beta * (cand - s)      # 沿 d 广播" },
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        { kind: "code", title: "验收测试（摘自 python/tests/test_loop.py）", source: { py: "python/tests/test_loop.py" } },
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: { text: "cd python\nuv run pytest tests/test_loop.py -q\nuv run pytest exercises -k day5 -q" },
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "循环 T 次就等于一个 T 倍深的模型。",
      fact: "执行深度相同，但独立参数只有一份；表达能力、优化难度和结果都不同，增加轮数也不保证质量提升。",
    },
    { myth: "共享参数的梯度取各轮的平均。", fact: "是求和：每次使用各贡献一份，PyTorch 把它们累加到同一个 .grad。" },
    { myth: "为了省显存，可以在每轮之后 detach 隐状态。", fact: "那会截断前几轮的梯度，变成另一种（截断）训练方式；本项目要求完整展开。" },
    { myth: "门控 β 接近 0 时模型自动停止计算。", fact: "β 只缩小更新幅度，T 轮计算照常执行；动态停止是另一个机制。" },
  ],
  criteria: [
    { id: "formula", text: "写出门控更新公式，并说明 β 的形状与广播方式。" },
    { id: "params", text: "区分共享核心参数与逐轮门控参数，算出参数量随 T 的变化。" },
    { id: "grad", text: "证明共享梯度 = 各轮贡献之和，并验证 3w²x。" },
    { id: "bounds", text: "实现 LoopCore，β = 0 / 1 的边界测试通过。" },
  ],
  exercise: {
    file: "python/exercises/day5_loop.py",
    test: "python/exercises/tests/test_day5.py",
    command: "uv run pytest exercises -k day5",
  },
  references: ["dehghani2018", "geiping2025", "pytorch-autograd", "glm54"],
};
