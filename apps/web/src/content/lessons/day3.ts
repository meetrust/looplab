import type { Lesson } from "../types";

export const day3: Lesson = {
  id: "day3",
  day: 3,
  c: "l2",
  eyebrow: "DAY 3 · TRANSFORMER",
  title: "Transformer：注意力、归一化与位置编码",
  short: "Transformer",
  summary:
    "从“每个位置该看哪些历史位置”出发，推导缩放点积注意力、因果掩码与多头拆分，再把 RMSNorm、残差、SwiGLU 和 RoPE 组装成一个 Decoder-only Block。",
  minutes: 240,
  prerequisites: ["Day 1：矩阵乘法与 Autograd", "Day 2：Softmax、交叉熵与 next-token 预测"],
  goals: [
    "写出 $Q=XW_Q$、$A=\\operatorname{softmax}(QK^\\top/\\sqrt{d_k}+M)$、$O=AV$ 中每个张量的形状，并说明 Softmax 沿哪一维。",
    "解释除以 $\\sqrt{d_k}$ 的原因，以及为什么被遮罩位置的权重必须严格为 0。",
    "把单头注意力扩展为多头：拆分、并行计算、拼接、输出投影，并计算参数量 $4d^2$。",
    "说明 Pre-Norm 残差、RMSNorm、SwiGLU 与 RoPE 在 Block 中的位置和作用。",
    "用“修改未来 token，之前位置的 logits 不变”的测试验证自己的实现是因果的。",
  ],
  deliverable: "一个 Decoder-only Mini GPT（标准 MHA + RoPE + RMSNorm + SwiGLU），通过因果性测试。",
  sections: [
    {
      stage: "intuition",
      title: "每个位置需要一份“按相关性加权的历史摘要”",
      blocks: [
        {
          kind: "p",
          text: "Bigram 模型只看前一个 token。要预测“变量 c 的值”，模型必须回头找到很早以前的赋值语句。我们需要一种机制：对每个位置 $i$，从所有历史位置 $j \\le i$ 里取信息，取多少由内容决定，而不是由固定的距离决定。",
        },
        {
          kind: "p",
          text: "注意力把这件事拆成三步：位置 $i$ 发出一个**查询** $q_i$（我在找什么），每个位置 $j$ 提供一个**键** $k_j$（我有什么）和一个**值** $v_j$（如果你选中我，我给你什么）。查询和键的点积越大，$j$ 被分到的权重越大；输出是值的加权平均。",
        },
        {
          kind: "predict",
          id: "d3-p1",
          question: "对一个长度为 4 的序列做因果自注意力，第 1 个位置（下标 0）的注意力权重是什么？",
          options: ["四个位置各 0.25", "只看自己，权重为 [1, 0, 0, 0]", "取决于 Q 和 K 的数值", "全为 0"],
          correct: 1,
          explain:
            "第 0 个位置只能看到自己：掩码把 $j>0$ 的分数设为 $-\\infty$，Softmax 后只剩一个非零项，归一化后就是 1。实验室里第一行永远是 [1, 0, 0, 0]。",
        },
      ],
    },
    {
      stage: "math",
      title: "缩放点积注意力与因果掩码",
      blocks: [
        {
          kind: "p",
          text: "行向量批量写法：输入 $X \\in \\mathbb R^{N\\times d}$，每行是一个 token 的隐藏向量。三个投影矩阵 $W_Q, W_K \\in \\mathbb R^{d\\times d_k}$、$W_V \\in \\mathbb R^{d\\times d_v}$。",
        },
        { kind: "math", label: "EQ.3-1", tex: "Q = XW_Q,\\quad K = XW_K,\\quad V = XW_V" },
        {
          kind: "math",
          label: "EQ.3-2",
          tex: "A = \\operatorname{softmax}\\!\\left(\\frac{QK^\\top}{\\sqrt{d_k}} + M\\right),\\qquad M_{ij}=\\begin{cases}0 & j\\le i\\\\ -\\infty & j>i\\end{cases},\\qquad O = AV",
        },
        {
          kind: "p",
          text: "Softmax **沿最后一维**（键位置 $j$）进行：对每个查询位置 $i$，$\\sum_j A_{ij}=1$。被遮罩位置 $e^{-\\infty}=0$，所以 $A_{ij}=0$ 是精确的 0，而不是“很小的数”。实现时用 `-inf` 而不是 `-1e9`，后者在半精度下可能溢出或留下非零残差。",
        },
        {
          kind: "drill",
          id: "d3-scale",
          type: "derive",
          title: "推导：为什么除以 $\\sqrt{d_k}$",
          prompt:
            "设 $q, k$ 的每个分量独立、均值 0、方差 1。求点积 $q^\\top k=\\sum_{t=1}^{d_k} q_t k_t$ 的方差，并说明不缩放时 Softmax 会发生什么。",
          hints: [
            "先算单项 $q_t k_t$ 的均值和方差：独立零均值随机变量乘积的方差等于方差之积。",
            "$d_k$ 个独立项相加，方差相加。",
            "方差为 $d_k$ 意味着分数的典型幅度是 $\\sqrt{d_k}$。幅度很大时 Softmax 接近 one-hot，梯度接近 0。",
          ],
          answer: [
            {
              kind: "math",
              tex: "\\mathbb E[q_tk_t]=0,\\quad \\operatorname{Var}(q_tk_t)=\\mathbb E[q_t^2]\\mathbb E[k_t^2]=1\\;\\Rightarrow\\;\\operatorname{Var}(q^\\top k)=d_k",
            },
            {
              kind: "p",
              text: "除以 $\\sqrt{d_k}$ 后方差回到 1，与维度无关。不缩放时，$d_k=64$ 的分数标准差约为 8，Softmax 几乎把全部权重给最大的一项，其余位置的梯度 $A_{ij}(1-A_{ij})$ 趋近于 0，训练变慢。",
            },
          ],
        },
        {
          kind: "drill",
          id: "d3-mask",
          type: "derive",
          title: "推导：掩码为什么加在 Softmax 之前",
          prompt: "如果先做 Softmax，再把 $j>i$ 的权重乘以 0，结果和 EQ.3-2 相同吗？",
          hints: ["先 Softmax 时，分母包含了未来位置的 $e^{s_{ij}}$。", "乘 0 之后每行的和还等于 1 吗？"],
          answer: [
            {
              kind: "p",
              text: "不同。先 Softmax 时分母 $\\sum_{j} e^{s_{ij}}$ 包含未来位置，未来 token 的内容仍然影响了过去位置的权重大小（虽然被置零的那几项不再出现在输出里，但剩余权重被它们“稀释”了），而且每行的和小于 1。正确做法是先加 $-\\infty$ 再 Softmax，让未来位置既不出现在分子也不出现在分母。",
            },
          ],
        },
        {
          kind: "p",
          text: "**多头**：把 $d$ 拆成 $h$ 个子空间，每头维度 $d_h=d/h$。各头独立计算注意力，拼接后经过输出投影 $W_O \\in \\mathbb R^{d\\times d}$。四个投影共 $4d^2$ 个参数（本项目不使用 bias）。多头不增加参数量，它让不同的头学习不同的“查找规则”。",
        },
        {
          kind: "p",
          text: "**现代 Block**：Pre-Norm 结构 $x \\leftarrow x + \\operatorname{Attn}(\\operatorname{RMSNorm}(x))$，再 $x \\leftarrow x + \\operatorname{FFN}(\\operatorname{RMSNorm}(x))$。残差让梯度可以直接流回浅层；RMSNorm 只按均方根缩放（不减均值），参数是长度 $d$ 的增益。",
        },
        {
          kind: "math",
          label: "EQ.3-3",
          tex: "\\operatorname{RMSNorm}(x)=\\frac{x}{\\sqrt{\\tfrac1d\\sum_t x_t^2+\\varepsilon}}\\odot g,\\qquad \\operatorname{SwiGLU}(h)=W_d\\big[\\operatorname{SiLU}(W_gh)\\odot W_uh\\big]",
        },
        {
          kind: "p",
          text: "**RoPE**：把 $q, k$ 的相邻两维 $(x_{2t}, x_{2t+1})$ 看作复平面上的一个点，在位置 $m$ 旋转角度 $m\\theta_t$，$\\theta_t=10000^{-2t/d_h}$。旋转保持范数，并且 $\\langle R_m q, R_n k\\rangle$ 只依赖相对位置 $m-n$。RoPE 只作用于 $Q$ 和 $K$，不作用于 $V$。",
        },
        {
          kind: "drill",
          id: "d3-rope",
          type: "explain",
          title: "解释：RoPE 为什么只给出相对位置",
          prompt:
            "用二维旋转矩阵 $R(\\alpha)$ 的性质 $R(\\alpha)^\\top R(\\beta)=R(\\beta-\\alpha)$ 说明 $\\langle R(m\\theta)q, R(n\\theta)k\\rangle$ 只依赖 $n-m$。",
          hints: ["内积可以写成 $q^\\top R(m\\theta)^\\top R(n\\theta) k$。", "旋转矩阵是正交矩阵。"],
          answer: [
            {
              kind: "math",
              tex: "\\langle R(m\\theta)q,\\,R(n\\theta)k\\rangle = q^\\top R(m\\theta)^\\top R(n\\theta)\\,k = q^\\top R\\big((n-m)\\theta\\big)\\,k",
            },
            {
              kind: "p",
              text: "结果只含 $n-m$。绝对位置被“消掉”了，这是 RoPE 在长度外推上比绝对位置编码更稳健的原因之一（但并不保证任意外推）。",
            },
          ],
        },
      ],
    },
    {
      stage: "shapes",
      title: "一次前向中每个张量的形状",
      blocks: [
        {
          kind: "shapes",
          caption:
            "B = batch，N = 序列长度，d = 隐藏维度，h = 头数，d_h = d / h。代码使用行向量批量张量，nn.Linear 的 weight 形状为 (out, in)，即 W_Q = q.weight.T。",
          rows: [
            { name: "x", shape: "(B, N, d)", note: "Block 输入" },
            { name: "q(x) / k(x) / v(x)", shape: "(B, N, d)", note: "`nn.Linear(d, d, bias=False)`，各 $d^2$ 参数" },
            { name: "q, k, v（拆头后）", shape: "(B, h, N, d_h)", note: "`view(B, N, h, d_h).transpose(1, 2)`" },
            { name: "cos, sin", shape: "(N, d_h / 2)", note: "每个位置、每对维度一个角度" },
            { name: "scores", shape: "(B, h, N, N)", note: "`q @ k.transpose(-2, -1) / sqrt(d_h)` + 掩码" },
            { name: "weights", shape: "(B, h, N, N)", note: "`softmax(dim=-1)`，每行和为 1，上三角为 0" },
            { name: "weights @ v", shape: "(B, h, N, d_h)", note: "加权求和" },
            { name: "拼接", shape: "(B, N, d)", note: "`transpose(1, 2).reshape(B, N, d)`" },
            { name: "o(·)", shape: "(B, N, d)", note: "输出投影 $W_O$" },
          ],
        },
        {
          kind: "note",
          tone: "warn",
          title: "最常见的形状错误",
          text: "`transpose(1, 2)` 之后张量不再连续，直接 `view` 会报错；用 `reshape`，或先 `.contiguous()`。另一个常见错误是对 `dim=-2` 做 Softmax：那是在查询位置之间归一化，因果性和概率含义都错了。",
        },
      ],
    },
    {
      stage: "code",
      title: "参考实现（摘自 python/src/looplab）",
      blocks: [
        {
          kind: "pair",
          left: [
            {
              kind: "p",
              text: "单头版本先把数学写对：分数、掩码、Softmax、加权求和四行。`causal_mask` 返回上三角为 `-inf` 的矩阵，加到分数上。",
            },
            {
              kind: "p",
              text: "这一段与 Web 实验室的 TypeScript 引擎使用同一组 fixtures（`fixtures/attention.json`）交叉核对，误差小于 $10^{-9}$。",
            },
          ],
          right: [
            { kind: "code", title: "单头因果注意力", source: { py: "python/src/looplab/functional.py", region: "causal_attention" } },
          ],
        },
        { kind: "code", title: "多头因果自注意力 + RoPE", source: { py: "python/src/looplab/attention.py", region: "mha" } },
        {
          kind: "pair",
          left: [{ kind: "code", title: "RoPE", source: { py: "python/src/looplab/rope.py", region: "rope" } }],
          right: [
            { kind: "code", title: "Pre-Norm Block", source: { py: "python/src/looplab/block.py", region: "block" } },
            { kind: "code", title: "RMSNorm", source: { py: "python/src/looplab/norm.py", region: "rmsnorm" } },
          ],
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "先预测，再操作：把第 4 个 token 改成很大的数，哪几行输出会变？打开“修改未来 token”开关验证。再关闭因果掩码，观察同样的修改如何影响所有行。",
        },
        { kind: "lab", id: "attention" },
      ],
    },
    {
      stage: "implement",
      title: "从空白文件写出 Mini GPT 的注意力",
      blocks: [
        {
          kind: "p",
          text: "打开 `python/exercises/day3_attention.py`。文件里只有函数签名、形状注释和数学提示。按顺序完成三个待实现的部分，不要查看参考实现。",
        },
        {
          kind: "list",
          ordered: true,
          items: [
            "`causal_attention(q, k, v)`：单头，返回输出与权重。",
            "`MultiHeadAttention.forward`：拆头、RoPE、注意力、拼接、输出投影。",
            "`Block.forward`：两个 Pre-Norm 残差子层。",
          ],
        },
        {
          kind: "drill",
          id: "d3-impl",
          type: "implement",
          title: "实现：多头拆分与拼接",
          prompt:
            "给定 `x` 形状 `(B, N, d)` 与 `h` 个头，写出把 `q(x)` 变成 `(B, h, N, d_h)` 的一行代码，以及把注意力输出拼回 `(B, N, d)` 的一行代码。",
          hints: [
            "先 `view` 出头维度：`(B, N, h, d_h)`。",
            "再把头维度换到第 1 维，让每个头独立地做 `(N, d_h) @ (d_h, N)`。",
            "拼回时先换回 `(B, N, h, d_h)`，再合并最后两维。",
          ],
          answer: [
            {
              kind: "code",
              source: {
                text: "q = self.q(x).view(B, N, h, d_h).transpose(1, 2)   # (B, h, N, d_h)\nout = (weights @ v).transpose(1, 2).reshape(B, N, d)  # (B, N, d)",
              },
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        {
          kind: "p",
          text: "因果性测试是本课的验收核心：对同一批输入，把位置 $\\ge 8$ 的 token 全部替换，位置 $<8$ 的 logits 必须逐元素相等；替换的那些位置必须发生变化（否则说明模型根本没在看输入）。",
        },
        { kind: "code", title: "验收测试（摘自 python/tests/test_attention.py）", source: { py: "python/tests/test_attention.py" } },
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: {
            text: "cd python\nuv run pytest tests/test_attention.py -q          # 参考实现\nuv run pytest exercises -k day3 -q                  # 你的练习（默认针对 exercises/）",
          },
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "Softmax 沿 dim=-2 也可以，只是方向不同。",
      fact: "必须沿键位置（最后一维）归一化，每个查询一行概率；沿查询维归一化会让未来位置影响过去。",
    },
    {
      myth: "掩码用 -1e9 和 -inf 没区别。",
      fact: "float16 的最大值约 65504，-1e9 会溢出成 -inf 或产生 NaN；用 -inf 并保证每行至少有一个未遮罩位置（对角线）。",
    },
    { myth: "多头注意力的参数量是单头的 h 倍。", fact: "总维度 d 被拆分，不是复制：Q、K、V、O 四个投影始终是 4d²，与头数无关。" },
    { myth: "RoPE 也要作用在 V 上。", fact: "RoPE 只旋转 Q 和 K，让点积带上相对位置；V 是被汇总的内容，不需要旋转。" },
  ],
  criteria: [
    { id: "shapes", text: "不看笔记写出注意力每一步的张量形状，并指出 Softmax 的维度。" },
    { id: "scale", text: "推导出 Var(qᵀk) = d_k，并解释缩放的作用。" },
    { id: "mask", text: "说明掩码必须在 Softmax 之前加，且被遮罩位置权重严格为 0。" },
    { id: "impl", text: "独立实现 MultiHeadAttention 与 Block，练习测试全部通过。" },
    { id: "causal", text: "因果性测试通过：修改未来 token 不改变之前位置的 logits。" },
  ],
  exercise: {
    file: "python/exercises/day3_attention.py",
    test: "python/exercises/tests/test_day3.py",
    command: "uv run pytest exercises -k day3",
  },
  references: ["vaswani2017", "su2021rope", "zhang2019rms", "shazeer2020glu", "karpathy-gpt"],
};
