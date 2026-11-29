import { countParams, mulberry32, pick, REFERENCE_CONFIG } from "@looplab/core";
import type { BugItem, ChoiceItem, Item, NumericItem, ShapeItem } from "./types";

const fmt = (n: number) => n.toLocaleString("en-US");
const tuple = (xs: readonly number[]) => `(${xs.join(", ")})`;

/** 课内题目：原先每课一道的预测题升级为带错因反馈的单选，另加数值、形状、找错各示范题。 */

const CHOICE: ChoiceItem[] = [
  {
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
  },
  {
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
  },
  {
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
  },
  {
    kind: "choice",
    id: "d3-p1",
    lesson: "day3",
    level: 1,
    topic: "因果掩码",
    question: "对一个长度为 4 的序列做因果自注意力，第 1 个位置（下标 0）的注意力权重是什么？",
    options: [
      { text: "四个位置各 0.25", wrong: { tag: "causal-mask", why: "没有掩码且分数都相同时才是均匀的；第 0 个位置看不见后面 3 个位置。" } },
      { text: "只看自己，权重为 [1, 0, 0, 0]" },
      {
        text: "取决于 Q 和 K 的数值",
        wrong: { tag: "causal-mask", why: "只剩一个可见位置时，不论分数是多少，Softmax 都把全部权重给它。" },
      },
      { text: "全为 0", wrong: { tag: "causal-mask", why: "对角线永远可见；整行都被遮住时 Softmax 会得到 NaN，而不是 0。" } },
    ],
    correct: 1,
    hints: ["因果掩码下，位置 0 能看到哪些位置？", "只有一个非零项时，Softmax 归一化后它等于几？"],
    explain:
      "第 0 个位置只能看到自己：掩码把 $j>0$ 的分数设为 $-\\infty$，Softmax 后只剩一个非零项，归一化后就是 1。实验室里第一行永远是 [1, 0, 0, 0]。",
  },
  {
    kind: "choice",
    id: "d4-p1",
    lesson: "day4",
    level: 2,
    topic: "稀疏分发",
    question: "E = 4、k = 2、N = 5 个 token。稀疏实现一共要做多少次“专家前向”？",
    options: [
      { text: "4", wrong: { tag: "moe-dispatch-count", why: "4 是专家数；每个 token 都要在 2 个专家上各算一次。" } },
      { text: "5", wrong: { tag: "moe-dispatch-count", why: "5 是 token 数，对应 k = 1；这里 k = 2。" } },
      { text: "10" },
      {
        text: "20",
        wrong: { tag: "moe-dispatch-count", why: "$N\\cdot E = 20$ 是全专家（稠密参考）实现的次数，稀疏实现只算被选中的专家。" },
      },
    ],
    correct: 2,
    hints: ["每个 token 选几个专家？", "数一数 (token, 专家) 对一共有多少个。"],
    explain:
      "每个 token 选 2 个专家，共 $N\\cdot k=10$ 个 (token, 专家) 对；全专家实现是 $N\\cdot E=20$ 次。MoE Routing Lab 的读数里两者并列显示。",
  },
  {
    kind: "choice",
    id: "d4-balance",
    lesson: "day4",
    level: 2,
    topic: "负载均衡损失",
    question:
      "E = 4 个专家、Top-2 路由、N = 6 个 token，路由恰好均匀：每个专家分到 3 个槽位，平均路由概率都是 $1/4$。$L_{\\text{balance}} = E\\sum_e f_e\\,\\bar p_e$ 等于多少？",
    options: [
      { text: "1" },
      {
        text: "0.25",
        wrong: { tag: "balance-loss", why: "$\\sum_e f_e\\bar p_e = 4\\times\\tfrac14\\times\\tfrac14 = 0.25$，还要乘 $E = 4$。" },
      },
      {
        text: "2",
        wrong: {
          tag: "balance-norm-n",
          why: "按 $N$ 归一化时 $f_e = 3/6 = 0.5$，结果恰好等于 $k = 2$；本课程的 $f_e$ 按 $N\\cdot k = 12$ 个槽位归一化。",
        },
      },
      {
        text: "4",
        wrong: { tag: "balance-loss", why: "把 $\\bar p_e$ 当成了 1；它是该专家在所有 token 上的平均路由概率，均匀时为 $1/E$。" },
      },
    ],
    correct: 0,
    hints: ["$f_e$ 的分母是全部槽位数 $N\\cdot k$。均匀时每个专家占几分之几？", "$f_e$ 与 $\\bar p_e$ 都等于 $1/E$，代入公式。"],
    explain:
      "一共 $N\\cdot k = 12$ 个槽位，均匀时每个专家 3 个，$f_e = 1/4$；$\\bar p_e = 1/4$。$L = 4\\times4\\times\\tfrac14\\times\\tfrac14 = 1$，这就是“均匀路由时损失为 1”的由来。",
  },
  {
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
  },
  {
    kind: "choice",
    id: "d6-p1",
    lesson: "day6",
    level: 2,
    topic: "嵌入共享",
    question: "参考配置里 Embedding 与 LM Head 共享权重。如果取消共享，总参数增加多少？",
    options: [
      { text: "d", wrong: { tag: "tied-embedding", why: "d 是一个 token 向量的长度；LM Head 是整张 $V\\times d$ 矩阵。" } },
      { text: "V", wrong: { tag: "tied-embedding", why: "V 只是输出的个数；每个输出还连着 d 个输入。" } },
      { text: "Vd = 1,048,576" },
      { text: "4Vd", wrong: { tag: "tied-embedding", why: "模型只有一个 LM Head，在最后；4 个 Block 不各带一个。" } },
    ],
    correct: 2,
    hints: ["LM Head 把 d 维向量映射成 V 个 logits，它是什么形状的矩阵？", "参考配置 V = 4096、d = 256。"],
    explain:
      "LM Head 是一个 $d\\to V$ 的线性层，参数 $V\\times d=4096\\times256=1{,}048{,}576$。Architecture Builder 里关掉共享开关可以直接看到。",
  },
  {
    kind: "choice",
    id: "d7-p1",
    lesson: "day7",
    level: 3,
    topic: "计算量与参数量",
    question: "在“近似同参数量”的匹配下，四组中哪一组每个 token 的训练计算量最大？",
    options: [
      { text: "A · Dense", wrong: { tag: "compute-vs-params", why: "Dense 的每个 Block 只执行一次，执行量比循环模型少。" } },
      { text: "B · MoE", wrong: { tag: "compute-vs-params", why: "MoE 参数多，但每 token 只激活 k 个专家，执行量反而小。" } },
      { text: "C · Loop Dense" },
      { text: "四组相同", wrong: { tag: "compute-vs-params", why: "参数量相同，执行次数却不同：循环模型把核心执行 T 次。" } },
    ],
    correct: 2,
    hints: ["每组模型对一个 token 要执行几层？", "MoE 每个 token 会激活全部专家吗？"],
    explain:
      "同参数量时，循环模型的 Block 被执行更多次（$L_{\\text{eff}}=6$ 对比堆叠的 4），而 MoE 每 token 只激活 k 个专家。所以 C 的执行量最大。导入真实数据后看汇总表的“训练 FLOPs”列验证。",
  },
];

const SHAPE: ShapeItem = {
  kind: "shape",
  id: "d3-shape-scores",
  lesson: "day3",
  level: 2,
  topic: "多头注意力的形状",
  hints: ["拆头并转置之后，$Q$ 和 $K$ 的形状都是 $(B, h, N, d_h)$。", "$QK^\\top$ 消去最后一维 $d_h$，换成键的个数。"],
  variant(seed) {
    const r = mulberry32(seed);
    let [B, N, h, dh] = [2, 5, 4, 64];
    // 换数字时不会抽回课程里写明的那一组
    while (seed !== 0 && B === 2 && N === 5 && h === 4 && dh === 64) {
      B = pick(r, [1, 2, 4, 8]);
      h = pick(r, [2, 4, 8]);
      dh = pick(r, [16, 32, 64]);
      N = pick(
        r,
        [3, 5, 6, 7, 9, 10, 12].filter((n) => n !== h),
      );
    }
    const d = h * dh;
    return {
      question: `输入 $x$ 的形状是 $(B, N, d) = (${B}, ${N}, ${d})$，使用 $h = ${h}$ 个头。把 $Q$、$K$ 拆成多头并转置后计算注意力分数 $S = QK^\\top/\\sqrt{d_h}$。$S$ 的形状是？`,
      answer: [B, h, N, N],
      traps: [
        {
          shape: [B, N, h, h],
          tag: "transpose-heads",
          why: `拆头后没有把头维换到位置维前面，$(B, N, h, d_h)$ 直接相乘得到的是 ${tuple([B, N, h, h])}：在头之间做了注意力。`,
        },
        { shape: [B, N, N], tag: "transpose-heads", why: "少了头维：每个头各有一张 $N\\times N$ 的分数表，形状里要保留 $h$。" },
        { shape: [B, h, N, dh], tag: "scores-vs-output", why: "这是输出 $AV$ 的形状；分数 $QK^\\top$ 的最后一维是键的个数 $N$。" },
      ],
      explain: `$Q$、$K$ 拆头并转置后是 $(B, h, N, d_h) = ${tuple([B, h, N, dh])}$；$K^\\top$ 交换最后两维得 ${tuple([B, h, dh, N])}，相乘消去 $d_h$，每个头一张 $N\\times N$ 的分数表：${tuple([B, h, N, N])}。`,
    };
  },
};

const TRANSFER: NumericItem = {
  kind: "numeric",
  id: "d6-transfer",
  lesson: "day6",
  level: 4,
  topic: "换配置后的参数与深度",
  hints: [
    "参数量只看独立 Block 的个数；共享的 Core 只存一份，门控每轮一组。",
    "有效层数 $=\\text{Prelude}+\\text{Core}\\times T+\\text{Coda}$。",
  ],
  variant(seed) {
    const r = mulberry32(seed);
    let [prelude, core, coda, T] = [1, 3, 0, 2];
    while (seed !== 0 && prelude === 1 && core === 3 && coda === 0 && T === 2) {
      prelude = pick(r, [0, 1, 2]);
      core = pick(r, [1, 2, 3]);
      coda = pick(r, [0, 1, 2]);
      T = pick(r, [2, 3, 4]);
    }
    const c = { ...REFERENCE_CONFIG, prelude, core, coda, T };
    const p = countParams(c);
    const same = p.total === countParams(REFERENCE_CONFIG).total;
    return {
      question: `参考配置（d = ${c.d}、E = ${c.E}、k = ${c.k}、f = ${c.f}、V = ${c.vocab}，嵌入与 LM Head 共享，门控逐轮学习）改为 Prelude ${prelude}、Core ${core}、Coda ${coda}、T = ${T}。求总参数与有效层数 $L_{\\text{eff}}$。`,
      fields: [
        { id: "total", label: "总参数", answer: p.total, integer: true },
        { id: "depth", label: "有效层数", unit: "层", answer: p.effectiveDepth, integer: true },
      ],
      traps: [
        {
          field: "total",
          value: p.total + core * (T - 1) * p.block,
          tag: "loop-params-times-t",
          why: `把共享的 Core 按执行次数算了 ${T} 遍，多出 ${fmt(core * (T - 1) * p.block)}；Core 只存一份参数。`,
        },
        {
          field: "total",
          value: p.total - p.gates + (2 * c.d + 1),
          tag: "gates-per-round",
          why: `门控只算了一组；它每轮一组，共 ${T} 组 ${fmt(p.gates)} 个参数。`,
        },
        {
          field: "depth",
          value: prelude + core + coda,
          tag: "depth-ignores-t",
          why: `${prelude + core + coda} 是独立 Block 的个数；Core 要乘上 T = ${T}。`,
        },
      ],
      explain: `独立 Block ${prelude + core + coda} 个，每个 $P_{\\text{block}}$ = ${fmt(p.block)}；嵌入 $Vd$ = ${fmt(p.embedding)}；门控 $T(2d+1)$ = ${fmt(p.gates)}；末层 RMSNorm ${c.d}。合计 ${fmt(p.total)}${same ? "，与参考配置相同：独立 Block 的个数没变" : ""}。有效层数 ${prelude} + ${core} × ${T} + ${coda} = ${p.effectiveDepth}。`,
    };
  },
};

const BUG: BugItem = {
  kind: "bug",
  id: "d3-bug-mask",
  lesson: "day3",
  level: 3,
  topic: "因果注意力的实现",
  question: "下面是单头因果注意力，其中一行错了。点出那一行，再选正确的改法。",
  lines: [
    "scores = q @ k.transpose(-2, -1) / math.sqrt(d_k)",
    "attn = torch.softmax(scores, dim=-1)",
    "attn = attn.masked_fill(causal_mask, 0.0)",
    "out = attn @ v",
  ],
  bugLine: 2,
  lineNotes: [
    "第 1 行正确：点积后除以 $\\sqrt{d_k}$。",
    "第 2 行本身正确：沿最后一维（键）归一化。问题出在掩码放在了它之后。",
    "",
    "第 4 行正确：用权重对 $V$ 加权求和。",
  ],
  fixes: [
    { text: '删掉第 3 行，在 Softmax 之前写 `scores = scores.masked_fill(causal_mask, float("-inf"))`' },
    {
      text: '把第 3 行的 `0.0` 改成 `float("-inf")`',
      wrong: { tag: "mask-after-softmax", why: "Softmax 已经算完，再把权重填成 $-\\infty$，乘 $V$ 后输出会出现 $-\\infty$ 或 NaN。" },
    },
    {
      text: "把第 2 行的 `dim=-1` 改成 `dim=-2`",
      wrong: { tag: "softmax-dim", why: "这会沿查询维归一化，未来位置反而影响过去；问题不在 Softmax 的维度。" },
    },
  ],
  correctFix: 0,
  hints: ["掩码应该作用在分数上，还是作用在 Softmax 之后的权重上？", "被遮住的位置在 Softmax 之后应该是 0，并且每行仍然和为 1。"],
  explain:
    "掩码必须加在 Softmax 之前：把未来位置的分数设为 $-\\infty$，Softmax 后它们的权重自然是 0，且每行仍和为 1。先 Softmax 再把权重填 0，这一行就不再和为 1，等于丢掉了一部分概率。",
};

export const LESSON_ITEMS: Item[] = [...CHOICE, SHAPE, TRANSFER, BUG];
