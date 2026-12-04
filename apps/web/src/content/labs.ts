import type { DataColor } from "@/components/ts/primitives";
import type { LabId } from "./types";

export interface LabMeta {
  id: LabId;
  no: number;
  c: DataColor;
  title: string;
  eyebrow: string;
  goal: string;
  formula: string;
  python: string;
  lesson: string;
}

/** 八个实验：数值全部由 packages/core 的确定性计算驱动，与 Python 参考实现共享 fixtures。颜色与配套课程一致。 */
export const LABS: LabMeta[] = [
  {
    id: "tensor",
    no: 1,
    c: "l1",
    title: "Tensor Playground",
    eyebrow: "SHAPES",
    goal: "编辑小矩阵，做矩阵乘法、转置和广播，看形状规则如何决定结果或报错。",
    formula: "C_{ij}=\\sum_k A_{ik}B_{kj}",
    python: "torch.matmul / 广播",
    lesson: "day1",
  },
  {
    id: "gradient",
    no: 2,
    c: "l1",
    title: "Gradient Playground",
    eyebrow: "BACKPROP",
    goal: "调整 w、b、x、y，逐节点看前向值与反向梯度，再走一步梯度下降。",
    formula: "\\frac{\\partial L}{\\partial w}=2(wx+b-y)\\,x",
    python: "loss.backward()",
    lesson: "day1",
  },
  {
    id: "softmax",
    no: 3,
    c: "l3",
    title: "Softmax & Cross Entropy",
    eyebrow: "PROBABILITY",
    goal: "改 logits、温度与正确标签，对照稳定 Softmax 与朴素实现，看交叉熵和它的梯度。",
    formula: "\\mathrm{CE}=\\log\\sum_j e^{z_j}-z_y",
    python: "functional.stable_softmax",
    lesson: "day2",
  },
  {
    id: "attention",
    no: 4,
    c: "l2",
    title: "Causal Attention Lab",
    eyebrow: "ATTENTION",
    goal: "编辑 X 与投影矩阵，看评分、掩码、权重热力图与输出，并验证修改未来 token 不影响过去。",
    formula: "A=\\mathrm{softmax}(QK^\\top/\\sqrt{d_k}+M)",
    python: "functional.causal_attention",
    lesson: "day3",
  },
  {
    id: "moe",
    no: 5,
    c: "l4",
    title: "MoE Routing Lab",
    eyebrow: "ROUTING",
    goal: "改专家数、k、路由分数，看 Top-K 选择、归一化权重、稀疏分发与负载统计。",
    formula: "g_e=p_e/\\sum_{j\\in\\mathcal A}p_j",
    python: "router.TopKRouter · moe.SparseMoE",
    lesson: "day4",
  },
  {
    id: "loop",
    no: 6,
    c: "l7",
    title: "Loop State Lab",
    eyebrow: "RECURRENCE",
    goal: "同一个核心反复作用于二维状态，观察门控如何控制每轮的更新步长，以及共享参数的梯度如何累加。",
    formula: "S_{r+1}=S_r+\\beta_r(\\hat S_{r+1}-S_r)",
    python: "recurrent.LoopCore",
    lesson: "day5",
  },
  {
    id: "architecture",
    no: 7,
    c: "l5",
    title: "Architecture Builder",
    eyebrow: "BUDGET",
    goal: "配置 d、E、k、f、核心深度与轮数，实时计算参数、执行量、存储与同深度不共享对照。",
    formula: "L_{\\text{eff}}=P+C\\cdot T+D",
    python: "config.count_parameters",
    lesson: "day6",
  },
  {
    id: "ablation",
    no: 8,
    c: "l6",
    title: "Ablation Workbench",
    eyebrow: "ABLATION",
    goal: "查看正式研究、历史 smoke 或导入 Python V2，核对预算、评估、种子配对和路由数据。",
    formula: "\\Delta=(x-x_{\\text{ref}})/x_{\\text{ref}}",
    python: "looplab experiment-v2",
    lesson: "day7",
  },
];

export const labById = (id: string) => LABS.find((l) => l.id === id);
