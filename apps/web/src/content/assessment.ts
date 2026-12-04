/** 独立复现与能力评估：评分规则（总分 100，建议结业线 85，同时须通过关键模块独立重建）。 */
export const RUBRIC: { id: string; title: string; points: number; evidence: string }[] = [
  { id: "lm", title: "语言建模", points: 10, evidence: "能写出自回归分解与交叉熵，Bigram 训练损失下降并能采样。" },
  {
    id: "attn",
    title: "Attention",
    points: 15,
    evidence: "从空白文件写出带因果掩码的多头注意力，形状与 Softmax 维度正确，通过因果性测试。",
  },
  { id: "block", title: "现代 Block", points: 10, evidence: "RMSNorm、Pre-Norm 残差、SwiGLU、RoPE 实现正确并能解释作用。" },
  { id: "moe", title: "MoE 路由与分发", points: 15, evidence: "Top-K 路由、归一化权重、按 token 稀疏分发，与全专家参考实现数值一致。" },
  {
    id: "balance",
    title: "负载均衡",
    points: 10,
    evidence: "写出 L_balance = E Σ f_e p̄_e 并说明有效位置上的 f 与 p̄ 的口径和可微性，区分辅助统计与实际专家分发。",
  },
  { id: "gate", title: "循环门控", points: 15, evidence: "实现逐轮独立门控 S_{r+1} = S_r + β_r(Ŝ − S_r)，固定 β = 0 / 1 的边界测试通过。" },
  { id: "shared", title: "共享梯度", points: 10, evidence: "证明共享参数的梯度等于各轮展开拷贝的梯度之和，并能解释 d(w³x)/dw = 3w²x。" },
  { id: "train", title: "训练与推理", points: 5, evidence: "训练循环、checkpoint 保存恢复、自回归生成都能跑通。" },
  {
    id: "analysis",
    title: "实验分析",
    points: 10,
    evidence: "2×2 消融报告含预算与误差、同种子配对和有效 n、Validation/Test 的难度分层及负结果。",
  },
];

export const PASS_LINE = 85;

export const REBUILD: { id: string; title: string; file: string; test: string }[] = [
  { id: "attention", title: "因果多头注意力", file: "exercises/day3_attention.py", test: "uv run pytest exercises -k day3" },
  { id: "moe", title: "Top-K 路由 + 稀疏 MoE", file: "exercises/day4_moe.py", test: "uv run pytest exercises -k day4" },
  { id: "loop", title: "Loop Core + 逐轮门控", file: "exercises/day5_loop.py", test: "uv run pytest exercises -k day5" },
  { id: "model", title: "Loop-MoE 语言模型与训练循环", file: "exercises/day6_model.py", test: "uv run pytest exercises -k day6" },
];

export const CLOSED_BOOK: { id: string; task: string; check: string }[] = [
  {
    id: "cb1",
    task: "不看任何资料，写出 causal_attention(q, k, v)，并给出每一步的张量形状。",
    check: "exercises/tests/test_day3.py 全部通过。",
  },
  {
    id: "cb2",
    task: "写出 TopKRouter.forward：返回 probs、indices、weights、counts 与 balance_loss。",
    check: "与全专家参考实现的输出差小于 1e−6。练习输入的全部位置都有效，counts 之和 = N·k。",
  },
  {
    id: "cb3",
    task: "写出 LoopCore.forward，核心 Block 只实例化一次，门控每轮一组参数。",
    check: "Block 前向钩子记录到的对象 id 只有 Core 个；参数数与 T 的关系正确。",
  },
  {
    id: "cb4",
    task: "推导默认参考配置的总参数 8,396,034，并说明哪些项随 T 变化。",
    check: "与 Architecture Builder、LoopLM.num_parameters() 三者一致。",
  },
  {
    id: "cb5",
    task: "设计一组“近似同训练 FLOPs”的 2×2 消融，写出匹配误差的计算方法。",
    check: '与 ablation.match_variants(…, "flops") 的口径一致。',
  },
];

export const SELF_CHECK: { id: string; text: string }[] = [
  { id: "sc1", text: "我能解释为什么 Top-1 在选择后重新归一化时 router 得不到语言模型损失的梯度。" },
  { id: "sc2", text: "我能区分总参数、单次激活参数、执行参数量、注意力开销、理论 KV Cache 与训练状态。" },
  { id: "sc3", text: "我能说明增加循环轮数为什么不等价于增加独立权重，也不保证质量提升。" },
  { id: "sc4", text: "我能解释 β = 0 时状态为何不变，并指出本实现仍执行全部 T 轮。" },
  { id: "sc5", text: "我能说出本项目哪些是原始论文定义、哪些是教学简化、哪些是实现选择。" },
  { id: "sc6", text: "我的消融报告列出配对差、样本 SD、SEM、有效 n 及缺失项。" },
];

export const DEFENSE: { q: string; points: string[] }[] = [
  {
    q: "如果把 T 从 2 增加到 4，参数量、每 token FLOPs、KV Cache 分别怎么变？为什么？",
    points: [
      "参数只多 2 组门控 2(2d+1)",
      "Block 算量随 L_eff 增长，learned 投影也随 T 增长",
      "理论缓存按每次 Block 执行各存一份 K 与 V 估算，当前生成重算上下文",
    ],
  },
  {
    q: "为什么稀疏 MoE 的实现不能写成“先算全部专家再乘掩码”？什么时候可以这样写？",
    points: ["那样计算量是 N·E 而不是 N·k", "只可作为等价性测试的参考实现"],
  },
  {
    q: "负载均衡损失里哪一项可微？只有它可微意味着什么？",
    points: ["f_e 来自 argmax/TopK 不可微", "梯度经 p̄_e 推动 router 降低过载专家的概率"],
  },
  {
    q: "门控 β 固定为 0 和 1 时模型分别退化成什么？你的测试怎么覆盖这两个边界？",
    points: ["β = 0 时 S_T = S_0，当前实现仍执行候选 Core", "β = 1：核心直接迭代 T 次"],
  },
  {
    q: "你的 2×2 消融里，D 没有赢。你会怎么写结论？",
    points: ["报告匹配方式与误差、种子差值和有效配对", "说明结论适用的任务、评估样本、训练预算与规模", "负结果同样有价值"],
  },
];
