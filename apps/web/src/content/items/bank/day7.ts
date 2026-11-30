import { countParams, estimateBudget, REFERENCE_CONFIG, standardError } from "@looplab/core";
import type { ChoiceItem, EstimateItem, Item, NumericItem, OrderItem, PeeItem } from "../types";
import { dec, fmt, params, pick, sci, tex } from "./util";

/** Day 7 · 科研实验。L1 ×2、L2 ×3、L3 ×2、L4 ×1。 */

const matchModes: ChoiceItem = {
  kind: "choice",
  id: "d7-match-modes",
  lesson: "day7",
  level: 1,
  topic: "预算匹配的口径",
  question: "四组模型按“同参数量”匹配后再比较验证损失。这样的比较回答的是哪个问题？",
  options: [
    { text: "存储成本（参数量）相同时，哪种架构更好" },
    {
      text: "训练计算量相同时，哪种架构更好",
      wrong: { tag: "budget-axes", why: "同参数量下循环模型执行更多次，训练 FLOPs 并不相同；那需要按 FLOPs 匹配。" },
    },
    {
      text: "所有成本都相同时，哪种架构更好",
      wrong: { tag: "budget-axes", why: "循环与 MoE 改变的正是参数与计算的关系，一次只能严格固定一个量。" },
    },
    { text: "用更少的数据时，哪种架构学得更快", wrong: { tag: "budget-axes", why: "数据量在所有组之间严格相同，不是这次比较的变量。" } },
  ],
  correct: 0,
  hints: ["匹配的是哪个量？其余的量还相同吗？", "循环模型与 MoE 的参数量和计算量是同涨同跌的吗？"],
  explain:
    "同参数量只回答“存储成本相同时谁更好”。循环模型执行更多次、MoE 每 token 激活更少，训练计算各不相同，所以报告里要同时写出 FLOPs 及其匹配误差。",
};

const synthetic: ChoiceItem = {
  kind: "choice",
  id: "d7-synthetic",
  lesson: "day7",
  level: 1,
  topic: "合成演示数据",
  question: "Workbench 载入了标着“合成演示数据”的结果，其中 D 组的验证损失最低。这个结果能写进实验报告吗？",
  options: [
    { text: "可以，注明“初步结果”即可", wrong: { tag: "synthetic-data", why: "合成数据不是任何模型的运行结果，加注释也不能当作结果。" } },
    { text: "不能：合成数据只用来演示界面，报告里只能出现真实运行的结果" },
    {
      text: "可以，只要和真实结果放在同一张表里对照",
      wrong: { tag: "synthetic-data", why: "放在一起反而更容易让读者误以为它是真实结果。" },
    },
    { text: "可以当作 D 组更好的旁证", wrong: { tag: "synthetic-data", why: "合成数据里的排名是人为设定的，不提供任何证据。" } },
  ],
  correct: 1,
  hints: ["合成数据是怎么来的？", "报告里的每个数字都要能对应到一次真实运行。"],
  explain: "合成演示数据只用来演示界面怎样读图，界面会醒目标注。报告里只能出现真实运行的结果，并写明规模、种子与设备。",
};

const matchError: NumericItem = {
  kind: "numeric",
  id: "d7-match-error",
  lesson: "day7",
  level: 2,
  topic: "匹配误差",
  hints: ["参照组是 D：误差 $=(x - x_{\\text{ref}})/x_{\\text{ref}}$。", "结果用百分数表示，可以为负。"],
  variant(seed) {
    const [ref, pct] = params(seed, [8_000_000, 5], (r) => [pick(r, [4_000_000, 6_000_000, 8_000_000]), pick(r, [-8, -5, -4, 3, 6])]);
    const x = (ref * (100 + pct)) / 100;
    return {
      question: `以 D 组为参照（总参数 ${fmt(ref)}），某一组调整中间维度后总参数是 ${fmt(x)}。它的相对匹配误差是多少？`,
      fields: [{ id: "e", label: "匹配误差", unit: "%", answer: pct, signed: true }],
      traps: [
        {
          field: "e",
          value: -pct,
          tag: "match-error-ref",
          why: pct > 0 ? "符号反了：本组比参照多，误差为正。" : "符号反了：本组比参照少，误差为负。",
        },
        { field: "e", value: ((x - ref) / x) * 100, tag: "match-error-ref", why: "分母用了本组的值；误差要除以参照组 D 的值。" },
      ],
      explain: `$\\varepsilon = (${tex(x)} - ${tex(ref)})/${tex(ref)} = ${pct > 0 ? "+" : ""}${pct}\\%$。换成本组当分母会得到 ${dec(((x - ref) / x) * 100, 2)}%，所以报告里要写明参照组。`,
    };
  },
};

const meanStd: NumericItem = {
  kind: "numeric",
  id: "d7-mean-std",
  lesson: "day7",
  level: 2,
  topic: "多种子的均值与标准差",
  hints: ["先求均值，再求各值与均值之差的平方和。", "样本标准差除以 $S - 1$，再开方。"],
  variant(seed) {
    const vals = params(seed, [0.18, 0.22, 0.2], (r) => {
      const base = pick(r, [0.2, 1.5, 2.1]);
      const offs = [-0.06, -0.04, -0.03, -0.02, 0.01, 0.02, 0.03, 0.05];
      const out: number[] = [];
      while (out.length < 3) {
        const v = Number((base + pick(r, offs)).toFixed(2));
        if (!out.includes(v)) out.push(v);
      }
      return out;
    });
    const S = vals.length;
    const mean = vals.reduce((a, v) => a + v, 0) / S;
    const ss = vals.reduce((a, v) => a + (v - mean) ** 2, 0);
    return {
      question: `同一配置用 ${S} 个种子训练，验证损失分别是 ${vals.join("、")}。均值与样本标准差各是多少？`,
      fields: [
        { id: "mean", label: "均值", answer: mean },
        { id: "std", label: "样本标准差", answer: Math.sqrt(ss / (S - 1)), rel: 2e-3 },
      ],
      traps: [
        { field: "std", value: Math.sqrt(ss / S), tag: "sample-std", why: "除以了 S；样本标准差除以 $S - 1$。" },
        { field: "std", value: ss / (S - 1), tag: "sample-std", why: "这是方差，还要开平方。" },
      ],
      explain: `均值 ${dec(mean, 4)}；平方和 ${dec(ss, 6)}，除以 $S - 1 = ${S - 1}$ 后开方得 ${dec(Math.sqrt(ss / (S - 1)), 4)}。种子数这么少时，标准差本身的估计也很粗。`,
    };
  },
};

const workflow: OrderItem = {
  kind: "order",
  id: "d7-workflow",
  lesson: "day7",
  level: 2,
  topic: "消融实验的流程",
  question: "把一次 2×2 消融实验的五个步骤排成正确顺序。",
  cards: [
    { id: "tests", text: "让实现的测试全部通过（因果性、稀疏 = 全专家参考、共享梯度）" },
    { id: "budget", text: "固定数据与种子，按参照组匹配预算" },
    { id: "train", text: "每组用多个种子分别训练" },
    { id: "aggregate", text: "汇总均值 ± 标准差" },
    { id: "write", text: "写结论与局限（包括负结果）" },
  ],
  traps: [
    { first: "train", second: "tests", tag: "verify-first", why: "先训练再测试：实现错误会伪装成架构差异，白白浪费训练时间。" },
    { first: "write", second: "aggregate", tag: "overclaim", why: "还没汇总多个种子就写结论，容易把种子间的波动当成架构差异。" },
  ],
  hints: ["什么问题会伪装成“架构差异”？要先排除它。", "结论依据的是哪一步的输出？"],
  explain:
    "先用测试排除实现错误，再固定数据与种子、匹配预算，多种子训练，汇总均值 ± 标准差，最后写结论与局限。顺序反了，结论就可能是实现错误或随机波动造成的。",
};

const computeMost: ChoiceItem = {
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
};

const conclusion: ChoiceItem = {
  kind: "choice",
  id: "d7-conclusion",
  lesson: "day7",
  level: 3,
  topic: "怎样写结论",
  question: "A 组验证损失 0.20 ± 0.04，D 组 0.22 ± 0.03（各两个种子）。结论应该怎么写？",
  options: [
    { text: "A 优于 D", wrong: { tag: "overclaim", why: "0.02 的差异小于种子间的波动，不足以排序。" } },
    {
      text: "D 的实现可能有错，因为它应该更好",
      wrong: { tag: "overclaim", why: "不要求 D 胜出。实现是否正确由测试判断，不由结果的好坏判断。" },
    },
    { text: "在这个 tiny 设置下没有观察到可分辨的差异；要下结论需要更多种子、更长训练或更大规模" },
    { text: "两种架构的效果相同", wrong: { tag: "overclaim", why: "没有观察到差异不等于证明相同；两个种子对波动的估计也很粗。" } },
  ],
  correct: 2,
  hints: ["两组均值之差与各自的标准差相比是大是小？", "“没有观察到差异”和“没有差异”是一回事吗？"],
  explain:
    "差异远小于种子间的波动，结论只能是“没有观察到可分辨的差异”。这是有价值的负结果：它说明这个设置不足以区分这些架构，并指出要改进什么。",
};

const flops: EstimateItem = {
  kind: "estimate",
  id: "d7-flops",
  lesson: "day7",
  level: 4,
  topic: "每 token 的前向计算量",
  hints: [
    "每次 Block 执行：注意力投影 $8d^2$、router $2dE$、k 个专家 $6kdf$、注意力打分约 $2d(N+1)$；最后 LM Head $2Vd$。",
    "乘以 $L_{\\text{eff}}$ 次 Block 执行；量级对就行。",
  ],
  variant(seed) {
    const [N, T] = params(seed, [512, 2], (r) => [pick(r, [256, 512, 1024, 2048]), pick(r, [1, 2, 3, 4])]);
    const c = { ...REFERENCE_CONFIG, context: N, T };
    const p = countParams(c);
    const answer = estimateBudget(c, p).forwardFlopsPerToken;
    return {
      question: `参考配置（$d = 256$、$E = 4$、$k = 2$、$f = 512$、$V = 4096$，Prelude 1、Core 2、Coda 1）取 $T = ${T}$（$L_{\\text{eff}} = ${p.effectiveDepth}$），上下文长度 $N = ${tex(N)}$。每个 token 一次前向大约多少 FLOPs（只计矩阵乘法）？`,
      answer,
      unit: "FLOPs",
      explain: `$L_{\\text{eff}}\\cdot[8d^2 + 2dE + 6kdf + 2d(N+1)] + 2Td + 2Vd \\approx ${tex(Math.round(answer))}$，约 ${sci(answer)}；训练约为 3 倍。参数量是 ${fmt(p.total)}：计算量主要由 $L_{\\text{eff}}$ 与每次执行激活的参数决定，而不是总参数。`,
    };
  },
};

const seedsPee: PeeItem = {
  kind: "pee",
  id: "d7-seeds-pee",
  lesson: "day7",
  level: 3,
  topic: "种子数与均值的标准误",
  hints: ["均值的标准误是 $\\sigma/\\sqrt S$。", "标准误要变成原来的 $1/k$，$\\sqrt S$ 就要变成原来的 $k$ 倍。"],
  variant(seed) {
    const [sigma, S1, k] = params(
      seed,
      [0.08, 4, 2],
      (r) => [pick(r, [0.04, 0.06, 0.08]), pick(r, [2, 3, 4]), pick(r, [2, 3])],
      ([_s, S1, k]) => S1 !== k,
    );
    const answer = S1 * k * k;
    const Ss = [S1, S1 * k, answer, answer * k];
    const se1 = standardError(sigma, S1);
    return {
      question: `某个消融指标在不同种子之间的标准差 σ = ${sigma}（合成演示数据）。用 ${S1} 个种子时，均值的标准误是 ${dec(se1, 3)}。要把均值的标准误降到原来的 1/${k}，一共需要多少个种子？先预测并锁定，再到实验里验证，最后选出解释。`,
      predict: { label: "需要的种子数", answer, abs: 0, unit: "个" },
      experiment: { kind: "seed-se", sigma, Ss, target: answer },
      task: `把种子数调到 S = ${answer}，对比 S = ${S1} 时的标准误。`,
      explanations: [
        {
          text: `标准误与种子数成反比，种子数乘 ${k} 就降到 1/${k}`,
          wrong: { tag: "se-linear", why: `标准误是 $\\sigma/\\sqrt S$：种子数乘 ${k} 只降到 $1/\\sqrt{${k}}$。` },
        },
        {
          text: "种子越多，种子间的标准差 σ 越小，所以误差下降",
          wrong: { tag: "std-shrinks", why: "σ 是单个种子之间的波动，不随 S 变小；变小的是均值的标准误。" },
        },
        {
          text: `标准误是 $\\sigma/\\sqrt S$：要降到 1/${k}，$\\sqrt S$ 要乘 ${k}，种子数要乘 ${k}² = ${k * k}`,
        },
        {
          text: "种子数只影响跑实验的时间，不影响能不能下结论",
          wrong: { tag: "overclaim", why: "均值差小于几倍标准误时，差异分辨不出来；种子数决定这个误差有多大。" },
        },
      ],
      correct: 2,
      traps: [
        { value: S1 * k, tag: "se-linear", why: `${S1 * k} 个种子只把标准误降到 $1/\\sqrt{${k}}$；要乘 ${k}² 才是 1/${k}。` },
        { value: k * k, tag: "se-linear", why: `${k}² 是倍数，还要乘原来的 ${S1} 个种子：${S1} × ${k * k} = ${answer}。` },
      ],
      explain: `均值的标准误 $\\sigma/\\sqrt S$：S = ${S1} 时 ${dec(se1, 3)}；降到 1/${k} 要 $\\sqrt S$ 变成 ${k} 倍，即 S = ${S1} × ${k}² = ${answer}，标准误 ${dec(standardError(sigma, answer), 3)}。所以多跑种子收益递减：误差每减半，算力要翻两番。`,
    };
  },
};

export const DAY7: Item[] = [matchModes, synthetic, matchError, meanStd, workflow, computeMost, conclusion, seedsPee, flops];
