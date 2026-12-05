import { softmax } from "@looplab/core";
import { moeBalance } from "../experiments";
import type { BugItem, ChoiceItem, Item, NumericItem, PeeItem, ShapeItem } from "../types";
import { dec, params, pick, tex, tuple } from "./util";

/** Day 4 · MoE。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const differentiable: ChoiceItem = {
  kind: "choice",
  id: "d4-differentiable",
  lesson: "day4",
  level: 1,
  topic: "哪一项可微",
  question: "负载均衡损失 $L_{\\text{balance}} = E\\sum_e f_e\\,\\bar p_e$ 里，哪一项不可微？",
  options: [
    { text: "$f_e$（Top-K 选择后每个专家分到的槽位比例）" },
    {
      text: "$\\bar p_e$（每个专家的平均路由概率）",
      wrong: { tag: "fe-differentiable", why: "$\\bar p_e$ 是 Softmax 概率的平均，可微；router 正是通过它得到均衡的梯度。" },
    },
    { text: "两项都不可微", wrong: { tag: "fe-differentiable", why: "$\\bar p_e$ 可微；否则这个损失对 router 毫无作用。" } },
    { text: "两项都可微", wrong: { tag: "fe-differentiable", why: "$f_e$ 是离散选择的计数，logits 改变一点不会让它连续变化。" } },
  ],
  correct: 0,
  hints: ["哪一项来自 Top-K 这个离散选择？", "Softmax 概率的平均对 logits 可微吗？"],
  explain:
    "$f_e$ 数的是有效位置上的 Top-K 槽位，是离散计数，不可微；$\\bar p_e$ 是 Softmax 概率的平均，可微。两者相乘后，梯度只经由 $\\bar p_e$ 回到 router，$f_e$ 起“加权”作用：负载越重的专家，概率被压得越多。",
};

const probsShape: ShapeItem = {
  kind: "shape",
  id: "d4-probs-shape",
  lesson: "day4",
  level: 1,
  topic: "路由概率的形状",
  hints: ["router 是一个 $d\\to E$ 的线性层。", "Softmax 在全部专家上计算，Top-K 是之后的事。"],
  variant(seed) {
    const [M, d, E, k] = params(
      seed,
      [10, 64, 4, 2],
      (r) => [pick(r, [6, 8, 10, 12]), pick(r, [32, 64, 128]), pick(r, [4, 8, 16]), pick(r, [1, 2])],
      ([M, d, E, k]) => M !== E && d !== E && k < E,
    );
    return {
      question: `展平后的隐藏状态 \`h\` 形状为 ${tuple([M, d])}，router 权重形状为 ${tuple([E, d])}，Top-${k} 路由。\`probs = softmax(h @ W_r.T, dim=-1)\` 的形状是？`,
      answer: [M, E],
      traps: [
        {
          shape: [M, k],
          tag: "moe-dispatch-count",
          why: `Softmax 在全部 ${E} 个专家上计算；Top-${k} 之后的 indices 与 weights 才是 ${tuple([M, k])}。`,
        },
        { shape: [E, M], tag: "matmul-shape", why: `$h W_r^\\top$ 是 ${tuple([M, d])} 乘 ${tuple([d, E])}，行是 token、列是专家。` },
        { shape: [M, d], tag: "matmul-shape", why: `router 把 ${d} 维映射成 ${E} 个专家的分数，最后一维是 ${E}。` },
      ],
      explain: `${tuple([M, d])} 乘 ${tuple([d, E])} 得 ${tuple([M, E])}：每个 token 对每个专家一个分数，Softmax 后每行和为 1。Top-${k} 再从每行挑出 ${k} 个。`,
    };
  },
};

const dispatchCount: ChoiceItem = {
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
};

const balance: ChoiceItem = {
  kind: "choice",
  id: "d4-balance",
  lesson: "day4",
  level: 2,
  topic: "负载均衡损失",
  question:
    "E = 4 个专家、Top-2 路由、N = 6 个有效位置，路由恰好均匀：每个专家分到 3 个槽位，平均路由概率都是 $1/4$。$L_{\\text{balance}} = E\\sum_e f_e\\,\\bar p_e$ 等于多少？",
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
  hints: ["$f_e$ 的分母是有效位置的槽位数 $N\\cdot k$。均匀时每个专家占几分之几？", "$f_e$ 与 $\\bar p_e$ 都等于 $1/E$，代入公式。"],
  explain:
    "一共 $N\\cdot k = 12$ 个槽位，均匀时每个专家 3 个，$f_e = 1/4$；$\\bar p_e = 1/4$。$L = 4\\times4\\times\\tfrac14\\times\\tfrac14 = 1$，这就是“均匀路由时损失为 1”的由来。",
};

const moeParams: NumericItem = {
  kind: "numeric",
  id: "d4-moe-params",
  lesson: "day4",
  level: 2,
  topic: "总参数与激活参数",
  hints: ["每个 SwiGLU 专家有三个 $d\\times f$ 的矩阵；router 是 $d\\times E$。", "每个 token 只经过 $k$ 个专家，但 router 每次都要算。"],
  variant(seed) {
    const [d, E, k, f] = params(
      seed,
      [256, 4, 2, 512],
      (r) => [pick(r, [64, 128, 256]), pick(r, [4, 8, 16]), pick(r, [1, 2]), pick(r, [128, 256, 512])],
      ([d, _E, _k, f]) => d !== f,
    );
    const total = 3 * E * d * f + d * E;
    const active = 3 * k * d * f + d * E;
    return {
      question: `一个 MoE FFN：$d = ${d}$、$E = ${E}$ 个 SwiGLU 专家、中间维度 $f = ${f}$、Top-${k} 路由（router 无 bias）。它的总参数是多少？每个 token 一次前向用到的参数（激活参数）是多少？`,
      fields: [
        { id: "total", label: "总参数", answer: total, integer: true },
        { id: "active", label: "激活参数", answer: active, integer: true },
      ],
      traps: [
        { field: "total", value: 3 * E * d * f, tag: "moe-params-vs-active", why: `漏了 router 的 $dE = ${tex(d * E)}$ 个参数。` },
        { field: "total", value: active, tag: "moe-params-vs-active", why: "这是激活参数；总参数包含全部 E 个专家。" },
        { field: "active", value: total, tag: "moe-params-vs-active", why: `每个 token 只经过 ${k} 个专家，没被选中的专家不参与计算。` },
        {
          field: "active",
          value: 3 * k * d * f,
          tag: "moe-params-vs-active",
          why: "router 对每个 token 都要算，它的 $dE$ 个参数也是激活的。",
        },
      ],
      explain: `总参数 $3Edf + dE = ${tex(3 * E * d * f)} + ${tex(d * E)} = ${tex(total)}$；激活参数 $3kdf + dE = ${tex(3 * k * d * f)} + ${tex(d * E)} = ${tex(active)}$。每 token 的矩阵乘法估算为专家 $6kdf$ FLOPs 加路由投影 $2dE$ FLOPs。`,
    };
  },
};

const LOGIT_POOL = [-1, -0.5, 0, 0.5, 1, 1.5, 2, 2.5];

const renorm: NumericItem = {
  kind: "numeric",
  id: "d4-renorm",
  lesson: "day4",
  level: 3,
  topic: "Top-2 重新归一化",
  hints: ["先对 4 个 logits 做 Softmax，再挑出最大的两个概率。", "两者各除以它们的和。也可以注意到：结果只取决于两个 logit 之差。"],
  variant(seed) {
    const z = params(seed, [2, 1, 0.5, -1], (r) => {
      const pool = [...LOGIT_POOL];
      const out: number[] = [];
      for (let i = 0; i < 4; i++) out.push(pool.splice(Math.floor(r() * pool.length), 1)[0]!);
      return out;
    });
    const p = softmax(z);
    const order = p.map((v, i) => [v, i] as const).sort((a, b) => b[0] - a[0]);
    const [p1, p2] = [order[0]![0], order[1]![0]];
    const g1 = p1 / (p1 + p2);
    return {
      question: `router 对 E = 4 个专家的 logits 是 $[${z.join(", ")}]$，Top-2 路由并重新归一化（renorm）。两个被选中专家的权重 $g$ 各是多少？（保留 3 位小数，先填较大的）`,
      fields: [
        { id: "g1", label: "较大的权重", answer: g1 },
        { id: "g2", label: "较小的权重", answer: 1 - g1 },
      ],
      traps: [
        {
          field: "g1",
          value: p1,
          tag: "topk-renorm",
          why: `${dec(p1)} 是 Softmax 概率本身；renorm 还要除以被选中两项之和 ${dec(p1 + p2)}。`,
        },
        {
          field: "g2",
          value: p2,
          tag: "topk-renorm",
          why: `${dec(p2)} 是 Softmax 概率本身；renorm 还要除以被选中两项之和 ${dec(p1 + p2)}。`,
        },
      ],
      explain: `Softmax 得 $p = [${p.map((v) => dec(v)).join(", ")}]$，Top-2 是 ${dec(p1)} 与 ${dec(p2)}。重新归一化：$g = ${dec(p1)}/${dec(p1 + p2)} = ${dec(g1)}$ 与 ${dec(1 - g1)}。它等于两个 logit 之差的 sigmoid：其余专家的 logits 完全不影响 $g$。`,
    };
  },
};

const dispatchBug: BugItem = {
  kind: "bug",
  id: "d4-dispatch-bug",
  lesson: "day4",
  level: 3,
  topic: "展平分发表",
  question:
    "下面把 Top-K 路由的结果（`indices`、`weights`，形状都是 (M, k)）展平成分发表。测试发现专家收到的 token 不对。点出错的那一行，再选改法。",
  lines: [
    "flat_expert = indices.reshape(-1)          # (M·k,)",
    "flat_weight = weights.reshape(-1)          # (M·k,)",
    "flat_token = torch.arange(M).repeat(k)     # (M·k,)",
    "slots = (flat_expert == e).nonzero(as_tuple=True)[0]",
  ],
  bugLine: 2,
  lineNotes: [
    "第 1 行正确：按行展平，第 t 个 token 的 k 个槽位相邻。",
    "第 2 行正确：与第 1 行同样按行展平，权重与专家一一对应。",
    "",
    "第 4 行正确：找出分给专家 e 的槽位。",
  ],
  fixes: [
    {
      text: "`flat_token = torch.arange(M * k)`",
      wrong: { tag: "moe-dispatch-count", why: "槽位编号不是 token 编号：M·k 个槽位只对应 M 个 token，下标会越界。" },
    },
    { text: "`flat_token = torch.arange(M).repeat_interleave(k)`" },
    {
      text: "`flat_token = torch.arange(M).repeat_interleave(E)`",
      wrong: { tag: "moe-dispatch-count", why: "每个 token 占 k 个槽位，不是 E 个；长度变成 M·E，与 `flat_expert` 对不上。" },
    },
  ],
  correctFix: 1,
  hints: [
    "`indices.reshape(-1)` 按行展平：第 0 个 token 的 k 个槽位在最前面。",
    "`repeat(k)` 得到 [0, 1, …, M−1, 0, 1, …]，它和第 1 行的排列一致吗？",
  ],
  explain:
    "按行展平后槽位的顺序是 (token 0, 槽 0)、(token 0, 槽 1)、(token 1, 槽 0)……，所以 token 编号要写成 [0, 0, 1, 1, …]，即 `repeat_interleave(k)`。`repeat(k)` 给出 [0, 1, …, 0, 1, …]，专家与 token 就错位了。",
};

const growE: NumericItem = {
  kind: "numeric",
  id: "d4-grow-e",
  lesson: "day4",
  level: 4,
  topic: "增加专家数的代价",
  hints: ["参数：每多一个专家多 $3df$，router 多 $d$。", "每 token 的计算：专家部分只取决于 k；router 的 $2dE$ FLOPs 随 E 增长。"],
  variant(seed) {
    const [d, k, f, E1, E2] = params(seed, [256, 2, 512, 4, 16], (r) => [
      pick(r, [128, 256]),
      pick(r, [1, 2]),
      pick(r, [256, 512]),
      pick(r, [4, 8]),
      pick(r, [16, 32]),
    ]);
    const dE = E2 - E1;
    return {
      question: `一个 MoE FFN（$d = ${d}$、$f = ${f}$、Top-${k}）把专家数从 $E = ${E1}$ 增加到 $E = ${E2}$。FFN 的参数（含 router）增加多少？每个 token 一次前向的矩阵乘法 FLOPs（含 router，1 次乘加 = 2 FLOPs）增加多少？`,
      fields: [
        { id: "params", label: "参数增加", answer: (3 * d * f + d) * dE, integer: true },
        { id: "flops", label: "每 token FLOPs 增加", answer: 2 * d * dE, integer: true },
      ],
      traps: [
        {
          field: "params",
          value: 3 * d * f * dE,
          tag: "moe-params-vs-active",
          why: `漏了 router：每多一个专家，router 多 $d = ${d}$ 个参数。`,
        },
        {
          field: "flops",
          value: 6 * d * f * dE,
          tag: "moe-params-vs-active",
          why: `每个 token 仍只经过 ${k} 个专家。选中的专家可以改变，但专家计算项仍为 $6kdf$。`,
        },
        { field: "flops", value: 0, tag: "moe-params-vs-active", why: "router 要对全部 E 个专家打分，它的计算随 E 增长。" },
      ],
      explain: `参数增加 $(3df + d)\\,\\Delta E = ${tex(3 * d * f + d)}\\times${dE} = ${tex((3 * d * f + d) * dE)}$；每 token FLOPs 只多了 router 的 $2d\\,\\Delta E = ${tex(2 * d * dE)}$，专家部分仍是 $6kdf = ${tex(6 * k * d * f)}$。固定 $d$、$f$ 和 $k$ 时，增加专家数会增加存储容量及路由投影算量。`,
    };
  },
};

const balancePee: PeeItem = {
  kind: "pee",
  id: "d4-balance-pee",
  lesson: "day4",
  level: 3,
  topic: "路由集中时的负载均衡损失",
  hints: [
    "全部路由到专家 1 时：$f_1 = 1$，其余 $f_e = 0$，求和只剩一项。",
    "每个 token 都给专家 1 同样的概率，所以 $\\bar p_1$ 就是那个概率。",
  ],
  variant(seed) {
    const [E, N, pTop] = params(seed, [4, 8, 0.7], (r) => [pick(r, [4, 8]), pick(r, [8, 16]), pick(r, [0.6, 0.7, 0.8])]);
    const uniform = N / E;
    const skews = [...new Set([uniform, N / 2, (3 * N) / 4, N])].sort((a, b) => a - b);
    const answer = Number((E * pTop).toFixed(2));
    const rest = dec((1 - pTop) / (E - 1), 3);
    return {
      question: `E = ${E} 个专家、Top-1 路由、N = ${N} 个 token。每个 token 给自己选中的专家 ${pTop} 的概率，其余 ${E - 1} 个专家各 ${rest}。均匀路由（每个专家 ${uniform} 个 token）时 $L_{\\text{balance}} = 1$。如果 ${N} 个 token 全部路由到专家 1，$L_{\\text{balance}}$ 是多少？先预测（两位小数）并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: "全部路由到专家 1 时的损失", answer, abs: 0.01 },
      experiment: { kind: "moe-balance", N, E, pTop, skews, target: N },
      task: `把路由到专家 1 的 token 数调到 ${N}，读出 $L_{\\text{balance}}$。`,
      explanations: [
        {
          text: "损失恒为 1，与路由是否均匀无关",
          wrong: { tag: "balance-constant", why: "只有路由均匀时才等于 1；越集中，$\\sum f_e\\bar p_e$ 越大。" },
        },
        {
          text: "全部槽位都给了专家 1（$f_1 = 1$），它的平均概率 $\\bar p_1$ 也最大，乘积和随之变大；均匀时才是最小值 1",
        },
        {
          text: "集中到一个专家时损失为 0，说明路由很确定",
          wrong: { tag: "balance-constant", why: "这个损失衡量的是不均匀：越集中越大，不会是 0。" },
        },
        {
          text: "只有 $f$ 会变，$\\bar p$ 不随路由变化",
          wrong: {
            tag: "fe-differentiable",
            why: "$\\bar p_e$ 是路由概率的平均，偏爱哪个专家，它的 $\\bar p$ 就高；梯度正是经由 $\\bar p$ 回到 router。",
          },
        },
      ],
      correct: 1,
      traps: [
        { value: 1, tag: "balance-constant", why: "1 是均匀路由时的值；路由集中时损失会变大。" },
        { value: pTop, tag: "balance-loss", why: `$f_1\\bar p_1 = ${pTop}$，还要乘专家数 $E = ${E}$。` },
        {
          value: E,
          tag: "balance-loss",
          why: `把 $\\bar p_1$ 当成了 1；每个 token 只给专家 1 ${pTop} 的概率，所以 $\\bar p_1 = ${pTop}$。`,
        },
      ],
      explain: `全部路由到专家 1：$f_1 = 1$、$\\bar p_1 = ${pTop}$，其余 $f_e = 0$。$L = E\\,f_1\\bar p_1 = ${E}\\times${pTop} = ${dec(moeBalance(N, E, pTop, N).balanceLoss, 2)}$。均匀时每个专家 $f_e = \\bar p_e = 1/E$，损失为 1。损失对 $\\bar p_1$ 的梯度把 router 往均匀方向推。`,
    };
  },
};

export const DAY4: Item[] = [differentiable, probsShape, dispatchCount, balance, moeParams, renorm, dispatchBug, balancePee, growE];
