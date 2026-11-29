import type { BugItem, ChoiceItem, EstimateItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem } from "../types";
import { dec, params, pick, tex, tuple } from "./util";

/** Day 3 · Transformer。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const causalFirst: ChoiceItem = {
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
};

const headsParams: ChoiceItem = {
  kind: "choice",
  id: "d3-heads-params",
  lesson: "day3",
  level: 1,
  topic: "多头的参数量",
  question: "$d = 256$ 的多头自注意力（Q、K、V、O 四个投影，无 bias）。头数从 4 改成 8，参数量怎么变？",
  options: [
    { text: "翻倍", wrong: { tag: "heads-multiply-params", why: "头是把 d 拆开，不是把投影复制一份。" } },
    {
      text: "减半，因为每头维度 $d_h$ 减半",
      wrong: { tag: "heads-multiply-params", why: "每头变小了，但头数变多了；所有头拼起来仍是 d 维。" },
    },
    { text: "不变，仍是 $4d^2 = 262{,}144$" },
    {
      text: "增加 $4\\times(8-4)\\times d$",
      wrong: { tag: "heads-multiply-params", why: "多头不引入每头独立的额外参数；四个投影始终是 $d\\times d$。" },
    },
  ],
  correct: 2,
  hints: ["Q 的投影矩阵形状是多少？它和头数有关吗？", "拆头只是 `view(B, N, h, d_h)`，不改变矩阵。"],
  explain:
    "四个投影都是 $d\\times d$ 的 `nn.Linear`，共 $4d^2 = 262{,}144$。拆头只是把输出 reshape 成 $h$ 份 $d_h = d/h$，参数量与头数无关。",
};

const scoresShape: ShapeItem = {
  kind: "shape",
  id: "d3-shape-scores",
  lesson: "day3",
  level: 2,
  topic: "多头注意力的形状",
  hints: ["拆头并转置之后，$Q$ 和 $K$ 的形状都是 $(B, h, N, d_h)$。", "$QK^\\top$ 消去最后一维 $d_h$，换成键的个数。"],
  variant(seed) {
    const [B, N, h, dh] = params(
      seed,
      [2, 5, 4, 64],
      (r) => [pick(r, [1, 2, 4, 8]), pick(r, [3, 5, 6, 7, 9, 10, 12]), pick(r, [2, 4, 8]), pick(r, [16, 32, 64])],
      ([_b, n, h]) => n !== h,
    );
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

const blockOrder: OrderItem = {
  kind: "order",
  id: "d3-block-order",
  lesson: "day3",
  level: 2,
  topic: "Pre-Norm Block",
  question: "把一个 Pre-Norm Transformer Block 的五步排成正确顺序（$x$ 是 Block 的输入）。",
  cards: [
    { id: "norm", text: "$a = \\operatorname{RMSNorm}(x)$" },
    { id: "attn", text: "$a = \\operatorname{MHA}(a)$（含 RoPE 与因果掩码）" },
    { id: "res1", text: "$h = x + a$" },
    { id: "ffn", text: "$m = \\operatorname{SwiGLU}(\\operatorname{RMSNorm}(h))$" },
    { id: "res2", text: "$y = h + m$" },
  ],
  traps: [{ first: "ffn", second: "res1", tag: "prenorm-order", why: "FFN 读的是加过注意力残差的 $h$，所以要先算出 $h = x + a$。" }],
  hints: ["Pre-Norm：每个子层先归一化输入，输出再加回残差。", "注意力子层在前，FFN 子层在后。"],
  explain:
    "Pre-Norm 的两个子层结构相同：$x + \\operatorname{Sub}(\\operatorname{RMSNorm}(x))$。先注意力（RMSNorm → MHA → 残差），再 FFN（RMSNorm → SwiGLU → 残差）。残差通路上的 $x$ 不经过归一化。",
};

const scale: NumericItem = {
  kind: "numeric",
  id: "d3-scale",
  lesson: "day3",
  level: 2,
  topic: "为什么要缩放分数",
  hints: [
    "$q^\\top k$ 是 $d_k$ 个独立乘积之和，每个乘积方差为 1。",
    "方差除以常数 $c$ 的平方：$\\operatorname{Var}(X/c) = \\operatorname{Var}(X)/c^2$。",
  ],
  variant(seed) {
    const [dk] = params(seed, [64], (r) => [pick(r, [16, 32, 128, 256])]);
    return {
      question: `$q$、$k$ 各有 $d_k = ${dk}$ 个分量，彼此独立、均值 0、方差 1。未缩放的分数 $q^\\top k$ 的标准差是多少？如果误把分数除以 $d_k$（而不是 $\\sqrt{d_k}$），方差会变成多少？`,
      fields: [
        { id: "std", label: "未缩放分数的标准差", answer: Math.sqrt(dk) },
        { id: "var", label: "除以 d_k 后的方差", answer: 1 / dk },
      ],
      traps: [
        { field: "std", value: dk, tag: "scale-var-std", why: `$d_k = ${dk}$ 是方差；标准差是它的平方根。` },
        { field: "std", value: 1, tag: "scale-var-std", why: "点积把 $d_k$ 个方差为 1 的项加在一起，方差会累加，不再是 1。" },
        { field: "var", value: 1, tag: "scale-var-std", why: "除以 $d_k$ 让标准差变成 $1/\\sqrt{d_k}$，方差是 $1/d_k$：分数被压得过小。" },
        { field: "var", value: 1 / Math.sqrt(dk), tag: "scale-var-std", why: "这是标准差；方差还要再平方。" },
      ],
      explain: `$\\operatorname{Var}(q^\\top k) = d_k = ${dk}$，标准差 $\\sqrt{${dk}} = ${dec(Math.sqrt(dk), 3)}$。除以 $\\sqrt{d_k}$ 方差回到 1；除以 $d_k$ 则方差变成 $1/d_k = ${dec(1 / dk, 5)}$，Softmax 会过于平坦。`,
    };
  },
};

const maskBug: BugItem = {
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

const causalPee: PeeItem = {
  kind: "pee",
  id: "d3-causal-pee",
  lesson: "day3",
  level: 3,
  topic: "修改一个 token 会影响哪些行",
  hints: ["因果掩码下，第 i 行的输出用到了哪些位置的键和值？", "被修改的 token 出现在哪些行的“可见范围”里？"],
  variant(seed) {
    const [n, j] = params(
      seed,
      [6, 4],
      (r) => {
        const n = pick(r, [4, 5, 6, 7, 8]);
        return [n, 2 + Math.floor(r() * (n - 2))];
      },
      ([n, j]) => j >= 2 && j <= n - 1 && n - j + 1 !== j - 1,
    );
    const answer = n - j + 1;
    return {
      question: `长度为 ${n} 的序列做单头因果自注意力。只修改第 ${j} 个 token（从 1 开始数）的输入向量，输出的 ${n} 行里有几行会改变？先预测并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: "会改变的行数", answer, abs: 0, unit: "行" },
      experiment: { kind: "causal-change", n, target: j },
      task: `修改第 ${j} 个 token，并保持因果掩码打开。`,
      explanations: [
        {
          text: "只有被修改的那一行会变，其他行的查询没有变",
          wrong: { tag: "causal-mask", why: "后面的位置也能看到被修改的 token：它们用到了它的键和值。" },
        },
        {
          text: "所有行都会变，因为 Softmax 的分母包含全部位置",
          wrong: { tag: "causal-mask", why: "被遮住的位置分数是 $-\\infty$，$e^{-\\infty} = 0$，不进入分母。" },
        },
        { text: `第 i 行只能看到 $j \\le i$ 的位置，所以只有第 ${j} 行及之后的行用到了被修改的 token` },
        {
          text: "它之前的行会变，因为后面的 token 会改变前面的注意力权重",
          wrong: { tag: "causal-mask", why: "方向反了：因果掩码保证未来的 token 不影响过去的位置。" },
        },
      ],
      correct: 2,
      traps: [
        { value: 1, tag: "causal-mask", why: "后面的位置也能看到被修改的 token，它们的输出同样会变。" },
        { value: n, tag: "causal-mask", why: `打开因果掩码时，前 ${j - 1} 行看不到第 ${j} 个 token。` },
        { value: j - 1, tag: "causal-mask", why: "方向反了：变化的是被修改位置及之后的行，不是之前的行。" },
      ],
      explain: `第 ${j} 个 token 的 $q$、$k$、$v$ 都变了。第 ${j} 行用它的新查询；第 ${j + 1}–${n} 行能看到它的键和值；前 ${j - 1} 行被掩码挡住，完全不受影响。共 ${n} − ${j} + 1 = ${answer} 行。Day 3 的因果性测试检查的正是“前面的行逐元素相等”。`,
    };
  },
};

const attnMemory: EstimateItem = {
  kind: "estimate",
  id: "d3-attn-mem",
  lesson: "day3",
  level: 4,
  topic: "注意力矩阵的显存",
  hints: ["注意力权重的形状是 $(B, h, N, N)$。", "bf16 每个数 2 字节；$N$ 翻倍时这个矩阵变成几倍？"],
  variant(seed) {
    const [B, h, N] = params(seed, [8, 16, 4096], (r) => [
      pick(r, [1, 4, 8, 16]),
      pick(r, [8, 12, 16, 32]),
      pick(r, [1024, 2048, 4096, 8192]),
    ]);
    const answer = B * h * N * N * 2;
    return {
      question: `batch = ${B}、${h} 个头、序列长度 $N = ${tex(N)}$。把一层的注意力权重 $(B, h, N, N)$ 以 bf16 完整存下来，大约要多少字节？可以写成 \`4.3e9\` 这样的科学计数。`,
      answer,
      unit: "字节",
      explain: `$B\\cdot h\\cdot N^2\\cdot 2 = ${B}\\times${h}\\times${tex(N)}^2\\times2 = ${tex(answer)}$ 字节，约 ${(answer / 1024 ** 3).toFixed(2)} GiB，而且这只是一层。显存随 $N^2$ 增长：$N$ 翻倍变成 4 倍。长上下文的实现通常分块计算，不把完整的 $N\\times N$ 矩阵存下来。`,
    };
  },
};

export const DAY3: Item[] = [causalFirst, headsParams, scoresShape, blockOrder, scale, maskBug, causalPee, attnMemory];
