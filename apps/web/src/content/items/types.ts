import type { MisconceptionId } from "../misconceptions";

/**
 * 题库数据模型。题目只写数据，判分在 ./grade.ts，展示在 components/quiz。
 * 行内文本同课程内容，使用受控标记：`代码`、$公式$、**加粗**。
 */

/** L1 识记 · L2 应用 · L3 分析 · L4 迁移 */
export type Level = 1 | 2 | 3 | 4;
export type Confidence = "sure" | "unsure" | "guess";

export const LEVEL_NAME: Record<Level, string> = { 1: "识记", 2: "应用", 3: "分析", 4: "迁移" };
export const CONFIDENCE_NAME: Record<Confidence, string> = { sure: "有把握", unsure: "不确定", guess: "猜的" };

/** 错误答案的专属反馈：为什么不对，以及它属于哪个误区 */
export interface Wrong {
  why: string;
  tag: MisconceptionId;
}

export interface Option {
  text: string;
  /** 正确选项不填；每个错误选项都必须填 */
  wrong?: Wrong;
}

interface Base {
  id: string;
  /** 所属课程；答错时“回到课程”的去处 */
  lesson: string;
  level: Level;
  topic: string;
  /** 逐级提示；看 1 级本题最高 70%，看 2 级及以上最高 40% */
  hints: string[];
}

export interface ChoiceItem extends Base {
  kind: "choice";
  question: string;
  code?: string;
  options: Option[];
  correct: number;
  explain: string;
}

export interface NumericField {
  id: string;
  label: string;
  unit?: string;
  answer: number;
  /** 整数题必须完全相等；否则按相对误差 rel（默认 1e−3）与绝对误差 abs 中较宽的一个 */
  integer?: boolean;
  /**
   * 答案可能为负：输入框改用文字键盘（手机的数字小键盘没有负号）。
   * 按题目整体设置、不随变式变化，键盘不会透露这一组数字的答案正负。
   */
  signed?: boolean;
  rel?: number;
  abs?: number;
}

/** 可换数字的题：variant(seed) 生成题面与标准答案；seed 为 0 时是课程里写明的那组数字 */
export interface NumericVariant {
  question: string;
  fields: NumericField[];
  /** 某一栏填了这个值时给出的专属反馈 */
  traps: ({ field: string; value: number } & Wrong)[];
  explain: string;
}

export interface NumericItem extends Base {
  kind: "numeric";
  variant: (seed: number) => NumericVariant;
}

export interface ShapeVariant {
  question: string;
  answer: number[];
  traps: ({ shape: number[] } & Wrong)[];
  explain: string;
}

export interface ShapeItem extends Base {
  kind: "shape";
  variant: (seed: number) => ShapeVariant;
}

/** 找错题：代码里恰有一行错；先点出那一行，再选改法 */
export interface BugItem extends Base {
  kind: "bug";
  question: string;
  lines: string[];
  bugLine: number;
  /** 点到没有错的行时的说明，按行号；错误行处留空字符串 */
  lineNotes: string[];
  fixes: Option[];
  correctFix: number;
  explain: string;
}

/** 排序题：卡片打乱给出，排成唯一正确的顺序。traps：把 first 放在 second 之前时给出的专属反馈 */
export interface OrderItem extends Base {
  kind: "order";
  question: string;
  /** 按正确顺序排列 */
  cards: { id: string; text: string }[];
  traps: ({ first: string; second: string } & Wrong)[];
  explain: string;
}

export interface EstimateVariant {
  question: string;
  answer: number;
  unit: string;
  explain: string;
}

/** 估算题：按对数尺度判分，差 2 倍以内满分、10 倍以内半分 */
export interface EstimateItem extends Base {
  kind: "estimate";
  variant: (seed: number) => EstimateVariant;
}

export interface Step {
  /** 这一步要回答的问题，例如“对 $z_i$ 求导” */
  prompt: string;
  options: Option[];
  correct: number;
}

/** 分步推导：每一步从 3 个候选式里选下一步 */
export interface StepsItem extends Base {
  kind: "steps";
  question: string;
  steps: Step[];
  explain: string;
}

/** 预测–实验–解释用到的内嵌实验 */
export type Experiment =
  | { kind: "softmax-temp"; logits: number[]; taus: number[]; target: number }
  | { kind: "causal-change"; n: number; target: number }
  /** N 个 token、E 个专家、Top-1；每个 token 给选中的专家 pTop 的概率；m 是路由到专家 1 的 token 数 */
  | { kind: "moe-balance"; N: number; E: number; pTop: number; skews: number[]; target: number }
  /** 标量线性核心 R(s) = a·s，从 s0 出发，固定 β 循环 T 轮 */
  | { kind: "loop-gate"; a: number; s0: number; betas: number[]; Ts: number[]; target: { beta: number; T: number } }
  /** a 的形状固定，b 的形状在 shapes 里切换；target 是 shapes 的下标。广播结果由引擎的 broadcastAlign 算出 */
  | { kind: "broadcast"; aName: string; bName: string; a: number[]; shapes: number[][]; target: number }
  /** 单样本线性回归 L = (wx + b − y)²：连续调用 backward() 的次数与是否每次先 zero_grad() */
  | { kind: "grad-accum"; w: number; b: number; x: number; y: number; Ns: number[]; target: { calls: number; zeroGrad: boolean } }
  /** 共享核心里的一层 MoE（E 个专家、Top-k）循环 T 轮；路由每轮相同或轮换 */
  | { kind: "loop-experts"; E: number; k: number; Ts: number[]; target: { T: number; routing: "same" | "rotate" } }
  /** 种子间标准差 σ 固定，比较不同种子数 S 下均值的标准误 */
  | { kind: "seed-se"; sigma: number; Ss: number[]; target: number };

export interface PeeVariant {
  question: string;
  /** 预测栏 */
  /** signed：同 NumericField.signed */
  predict: { label: string; answer: number; abs: number; unit?: string; signed?: boolean };
  experiment: Experiment;
  /** 到达目标状态时的说明，例如“把 τ 调到 0.25” */
  task: string;
  explanations: Option[];
  correct: number;
  traps: ({ value: number } & Wrong)[];
  explain: string;
}

/** 预测–实验–解释：先锁定预测，再在内嵌实验里调到指定状态，最后选解释 */
export interface PeeItem extends Base {
  kind: "pee";
  variant: (seed: number) => PeeVariant;
}

export type Item = ChoiceItem | NumericItem | ShapeItem | BugItem | OrderItem | EstimateItem | StepsItem | PeeItem;
export type ItemKind = Item["kind"];

export const KIND_NAME: Record<ItemKind, string> = {
  choice: "单选",
  numeric: "数值",
  shape: "形状",
  bug: "找错",
  order: "排序",
  estimate: "估算",
  steps: "分步推导",
  pee: "预测–实验–解释",
};
export const KIND_EYEBROW: Record<ItemKind, string> = {
  choice: "CHOOSE",
  numeric: "COMPUTE",
  shape: "SHAPE",
  bug: "FIND THE BUG",
  order: "ORDER",
  estimate: "ESTIMATE",
  steps: "DERIVE",
  pee: "PREDICT · RUN · EXPLAIN",
};

/** 可换一组数字的题 */
export const isParametric = (it: Item): it is NumericItem | ShapeItem | EstimateItem | PeeItem =>
  it.kind === "numeric" || it.kind === "shape" || it.kind === "estimate" || it.kind === "pee";

export type Answer =
  | { kind: "choice"; choice: number }
  | { kind: "numeric"; values: string[] }
  | { kind: "shape"; value: string }
  | { kind: "bug"; line: number; fix: number }
  /** 卡片 id 的当前顺序 */
  | { kind: "order"; order: string[] }
  | { kind: "estimate"; value: string }
  /** picks：每一步选定的候选；tried：练习模式下每一步先选错过的候选；done：练习模式下已核对通过的步数（关卡模式不用） */
  | { kind: "steps"; picks: number[]; tried: number[][]; done: number }
  /** locked：预测已锁定；reached：实验已调到目标状态 */
  | { kind: "pee"; predict: string; locked: boolean; reached: boolean; choice: number };
