import { countParams, loopExpertUsage, REFERENCE_CONFIG } from "@looplab/core";
import type { BugItem, ChoiceItem, Item, NumericItem, OrderItem, PeeItem, ShapeItem } from "../types";
import { fmt, params, pick, tex, tuple } from "./util";

/** Day 6 · Loop-MoE 组装、训练与生成。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const ceFlatten: ShapeItem = {
  kind: "shape",
  id: "d6-ce-flatten",
  lesson: "day6",
  level: 1,
  topic: "交叉熵前的形状",
  hints: ["`F.cross_entropy` 把第 1 维当作类别维。", "把所有位置当成一个大 batch：每行一个位置、每列一个词。"],
  variant(seed) {
    const [B, N, V] = params(
      seed,
      [8, 128, 4096],
      (r) => [pick(r, [4, 8, 16]), pick(r, [64, 128, 256]), pick(r, [354, 4096, 8192])],
      ([b, n]) => b !== n,
    );
    return {
      question: `模型输出 logits 的形状是 ${tuple([B, N, V])}，目标 \`y\` 的形状是 ${tuple([B, N])}。调用 \`F.cross_entropy(logits.view(...), y.view(-1))\` 时，logits 应该展平成什么形状？`,
      answer: [B * N, V],
      traps: [
        { shape: [B, N, V], tag: "ce-flatten", why: `不展平时 \`cross_entropy\` 把第 1 维（${N}）当成类别维。` },
        { shape: [B * N], tag: "ce-flatten", why: "这是目标 y 展平后的形状；logits 还要保留词表维。" },
        { shape: [B * N * V], tag: "ce-flatten", why: "全部展平就丢掉了“哪个位置、哪个词”的结构；词表维要单独保留。" },
      ],
      explain: `\`logits.view(-1, V)\` 得到 ${tuple([B * N, V])}：${fmt(B * N)} 个位置各一行；\`y.view(-1)\` 得到 ${tuple([B * N])}。交叉熵对这 ${fmt(B * N)} 行取平均。`,
    };
  },
};

const routes: ChoiceItem = {
  kind: "choice",
  id: "d6-routes",
  lesson: "day6",
  level: 1,
  topic: "MoE 执行次数",
  question: "参考配置（Prelude 1、Core 2、Coda 1、T = 2，四个 Block 都是 MoE）一次前向会产生几条路由记录（MoE 执行次数）？",
  options: [
    { text: "4", wrong: { tag: "depth-ignores-t", why: "4 是独立 Block 的个数；Core 的两个 Block 每轮各执行一次，共执行 2 × 2 次。" } },
    { text: "6" },
    { text: "2", wrong: { tag: "depth-ignores-t", why: "Prelude 与 Coda 也是 MoE Block，各执行一次。" } },
    { text: "8", wrong: { tag: "depth-ignores-t", why: "Prelude 与 Coda 不在循环里，只执行一次，不乘 T。" } },
  ],
  correct: 1,
  hints: ["哪些 Block 会被执行不止一次？", "$L_{\\text{eff}} = \\text{Prelude} + \\text{Core}\\times T + \\text{Coda}$。"],
  explain: "执行顺序是 prelude.0、core.0、core.1、core.0、core.1、coda.0：$1 + 2\\times2 + 1 = 6$ 次。负载均衡损失对这 6 次执行取平均。",
};

const tied: ChoiceItem = {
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
};

const blockParams: NumericItem = {
  kind: "numeric",
  id: "d6-block-params",
  lesson: "day6",
  level: 2,
  topic: "一个 MoE Block 的参数",
  hints: ["四项：注意力 $4d^2$、专家 $3Edf$、router $dE$、两处 RMSNorm $2d$。", "注意力与 router 都没有 bias。"],
  variant(seed) {
    const [d, E, f] = params(seed, [256, 4, 512], (r) => [pick(r, [128, 256, 512]), pick(r, [2, 4, 8]), pick(r, [256, 512, 1024])]);
    const attn = 4 * d * d;
    const experts = 3 * E * d * f;
    const answer = attn + experts + d * E + 2 * d;
    return {
      question: `一个 Pre-Norm MoE Block：$d = ${d}$、$E = ${E}$ 个 SwiGLU 专家、中间维度 $f = ${f}$，注意力与 router 都无 bias，两处 RMSNorm 各有一个增益向量。它有多少个参数？`,
      fields: [{ id: "p", label: "P_block", answer, integer: true }],
      traps: [
        {
          field: "p",
          value: attn + experts,
          tag: "block-param-terms",
          why: `漏了 router（$dE = ${tex(d * E)}$）与两处 RMSNorm（$2d = ${tex(2 * d)}$）。`,
        },
        { field: "p", value: attn + experts + d * E, tag: "block-param-terms", why: `漏了两处 RMSNorm 的增益：$2d = ${tex(2 * d)}$。` },
        { field: "p", value: attn + experts + 2 * d, tag: "block-param-terms", why: `漏了 router：$dE = ${tex(d * E)}$。` },
      ],
      explain: `$4d^2 + 3Edf + dE + 2d = ${tex(attn)} + ${tex(experts)} + ${tex(d * E)} + ${tex(2 * d)} = ${tex(answer)}$。参考配置（d = 256、E = 4、f = 512）就是 1,836,544。`,
    };
  },
};

const generateOrder: OrderItem = {
  kind: "order",
  id: "d6-generate-order",
  lesson: "day6",
  level: 2,
  topic: "自回归生成的一步",
  question: "把自回归生成中产生一个新 token 的五步排成正确顺序。",
  cards: [
    { id: "crop", text: "只保留最近 N 个 token（上下文长度）" },
    { id: "forward", text: "前向，取最后一个位置的 logits" },
    { id: "temp", text: "logits 除以温度 τ" },
    { id: "sample", text: "Softmax 后按概率采样一个 token" },
    { id: "append", text: "把新 token 拼到序列末尾" },
  ],
  traps: [
    {
      first: "sample",
      second: "temp",
      tag: "temp-before-softmax",
      why: "温度除的是 logits；Softmax 之后再除以 τ、重新归一化，分布不会改变。",
    },
  ],
  hints: ["位置编码与因果掩码只支持到上下文长度 N。", "温度作用在 Softmax 的输入上。"],
  explain:
    "截断到上下文长度 → 前向取最后一个位置 → $z/\\tau$ → Softmax 采样 → 拼接，然后重复。训练时每个位置都输出 logits，生成时只需要最后一个。",
};

const initialLoss: ChoiceItem = {
  kind: "choice",
  id: "d6-initial-loss",
  lesson: "day6",
  level: 3,
  topic: "读初始损失",
  question: "参考模型（V = 4096）训练第 0 步的损失是 10.6。下面哪一项最值得先检查？",
  options: [
    {
      text: "没问题，训练刚开始损失本来就大",
      wrong: { tag: "initial-loss", why: "均匀预测的损失是 $\\log 4096 \\approx 8.32$；10.6 比瞎猜还差。" },
    },
    { text: "学习率是不是太小", wrong: { tag: "initial-loss", why: "第 0 步还没有更新参数，学习率不影响这个数。" } },
    { text: "数据是不是太少、模型过拟合了", wrong: { tag: "initial-loss", why: "第 0 步还没有训练，谈不上过拟合。" } },
    { text: "输出层（与嵌入）的初始化尺度：logits 一开始就又尖又错" },
  ],
  correct: 3,
  hints: ["一个对所有 token 给出均匀分布的模型，损失是多少？", "第 0 步之前，参数被训练过吗？"],
  explain:
    "初始 logits 接近均匀时损失约为 $\\log V \\approx 8.32$。明显更高说明模型一开始就对错误答案很有把握，通常是输出层或嵌入的初始化尺度过大。这是 Day 6 调试清单的第一条。",
};

const paramBug: BugItem = {
  kind: "bug",
  id: "d6-param-bug",
  lesson: "day6",
  level: 3,
  topic: "共享权重的计数",
  question: "参考配置手算是 8,396,034，下面的计数代码却多出了 1,048,576。点出错的那一行，再选改法。",
  lines: [
    "self.embed = nn.Embedding(V, d)",
    "self.head = nn.Linear(d, V, bias=False)",
    "self.head.weight = self.embed.weight   # 共享",
    "n = sum(p.numel() for m in self.modules() for p in m.parameters(recurse=False))",
  ],
  bugLine: 3,
  lineNotes: [
    "第 1 行正确：嵌入表形状 (V, d)。",
    "第 2 行正确：LM Head 的权重也是 (V, d)，形状相同才能共享。",
    "第 3 行正确：两者指向同一个 Parameter 对象。",
    "",
  ],
  fixes: [
    {
      text: "删掉第 3 行",
      wrong: { tag: "param-dedupe", why: "不共享以后计数对得上，但模型多了 $Vd$ 个参数，不再是参考配置。" },
    },
    {
      text: "`n = sum(p.numel() for p in self.parameters()) - V * d`",
      wrong: { tag: "param-dedupe", why: "`parameters()` 已经去重，再减 $Vd$ 就把嵌入表本身也减掉了。" },
    },
    { text: "`n = sum(p.numel() for p in self.parameters())`" },
  ],
  correctFix: 2,
  hints: [
    "多出来的 1,048,576 恰好是 $V\\times d = 4096\\times256$。",
    "`self.modules()` 会分别给出 embed 和 head，它们各自的 `parameters()` 里有什么？",
  ],
  explain:
    "embed 与 head 是两个模块，共享同一个 Parameter；逐个模块收集再相加，这个权重被数了两次。`self.parameters()` 按对象去重，共享权重只出现一次。",
};

const transfer: NumericItem = {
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
    const [prelude, core, coda, T] = params(seed, [1, 3, 0, 2], (r) => [
      pick(r, [0, 1, 2]),
      pick(r, [1, 2, 3]),
      pick(r, [0, 1, 2]),
      pick(r, [2, 3, 4]),
    ]);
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

const expertsPee: PeeItem = {
  kind: "pee",
  id: "d6-experts-pee",
  lesson: "day6",
  level: 3,
  topic: "共享核心里用到的不同专家",
  hints: [
    "每一轮 Top-k 选 k 个专家；路由概率 $\\operatorname{softmax}(W_r h)$ 里的 $h$ 是这一轮进入核心的状态。",
    "每轮都选与之前不同的专家时，T 轮一共选了多少次？会不会超过专家总数？",
  ],
  variant(seed) {
    const [E, k, T] = params(
      seed,
      [8, 2, 3],
      (r) => [pick(r, [6, 8]), pick(r, [1, 2]), pick(r, [2, 3])],
      ([E, k, T]) => T * k < E,
    );
    const answer = loopExpertUsage(E, k, T, "rotate").distinct;
    return {
      question: `Loop-MoE 的共享核心里有一层 MoE：E = ${E} 个专家、Top-${k} 路由，核心循环 T = ${T} 轮。如果每一轮的路由都选与之前不同的专家，一个 token 在这一层一共用到多少个不同专家？先预测并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: `${T} 轮里用到的不同专家`, answer, abs: 0, unit: "个" },
      experiment: { kind: "loop-experts", E, k, Ts: [1, 2, 3, 4, 5], target: { T, routing: "rotate" } },
      task: `把轮数调到 T = ${T}，路由切换成“每轮轮换”。`,
      explanations: [
        {
          text: `共享核心每轮用同一组权重，所以每轮选的专家也一样，始终是 ${k} 个`,
          wrong: {
            tag: "loop-same-experts",
            why: "router 的 $W_r$ 共享，但每轮进入核心的状态 $h$ 不同，路由概率跟着变，选中的专家可以不同。",
          },
        },
        {
          text: "只要循环起来，所有专家都会被算一遍",
          wrong: { tag: "loop-all-experts", why: `每轮只算 ${k} 个；${T} 轮最多 ${T * k} 个，还有 ${E - T * k} 个这次一次也没算。` },
        },
        {
          text: `路由分数取决于每轮的状态，选中的专家可以变；每轮 ${k} 个，${T} 轮最多 ${T}×${k} 个，且不超过 E`,
        },
        {
          text: "循环 T 轮，存储的专家参数也变成 T 份",
          wrong: { tag: "loop-params-times-t", why: "存储的仍是同一份 E 个专家；T 只改变执行次数。" },
        },
      ],
      correct: 2,
      traps: [
        { value: k, tag: "loop-same-experts", why: `每轮相同时才是 ${k} 个；题目是每轮都换。` },
        { value: E, tag: "loop-all-experts", why: `${T} 轮只做了 ${T * k} 次选择，到不了全部 ${E} 个。` },
      ],
      explain: `每轮 Top-${k} 选 ${k} 个；路由概率 $\\operatorname{softmax}(W_r h)$ 随每轮进入核心的状态 $h$ 变化，每轮都换的上界是 $\\min(Tk, E) = \\min(${T * k}, ${E}) = ${answer}$。存储的始终是 ${E} 个专家，每轮执行的只有 ${k} 个：这就是参数计数里“唯一激活参数上界”的来源。把 T 继续调大，用到的专家数会停在 ${E}。`,
    };
  },
};

export const DAY6: Item[] = [ceFlatten, routes, tied, blockParams, generateOrder, initialLoss, paramBug, expertsPee, transfer];
