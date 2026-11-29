/**
 * 来源清单与核验状态。核验方式：2026-11-29 通过网页抓取读取标题、作者与摘要；
 * “支持的结论”只写原文确实支持的内容，项目自己的实现选择单独标注。
 */
export type RefStatus = "verified" | "partial" | "title-only";

export interface Reference {
  id: string;
  title: string;
  authors: string;
  year: string;
  url: string;
  kind: "论文" | "官方文档" | "官方博客" | "视频";
  status: RefStatus;
  checked: string;
  /** 本项目用它做什么 */
  use: string;
  /** 原文支持的结论（摘要或正文中核对过的部分） */
  supports: string;
  /** 本项目的教学简化或实现选择，与原文定义区分 */
  ours?: string;
}

export const CHECKED = "2026-11-29";

export const REFERENCES: Reference[] = [
  {
    id: "vaswani2017",
    title: "Attention Is All You Need",
    authors: "Ashish Vaswani 等 8 人",
    year: "2017（v7 2023-08-02）",
    url: "https://arxiv.org/abs/1706.03762",
    kind: "论文",
    status: "verified",
    checked: CHECKED,
    use: "缩放点积注意力、多头注意力与 Transformer 结构的原始定义",
    supports: "注意力 softmax(QKᵀ/√d_k)V、多头拆分、解码器中的因果掩码。",
    ours: "本项目用 Pre-Norm、RMSNorm、SwiGLU 与 RoPE 替换原文的 Post-Norm、LayerNorm、ReLU FFN 与正弦位置编码。",
  },
  {
    id: "dehghani2018",
    title: "Universal Transformers",
    authors: "Mostafa Dehghani 等 5 人",
    year: "2018（v3 2019-03-05）",
    url: "https://arxiv.org/abs/1807.03819",
    kind: "论文",
    status: "verified",
    checked: CHECKED,
    use: "同一 Block 沿深度反复作用的循环 Transformer 思想",
    supports: "对所有位置重复应用同一个自注意力块（循环归纳偏置），并带逐位置的动态停止机制。",
    ours: "本项目第一版固定轮数 T，不实现动态停止；门控更新步长不是停止机制。",
  },
  {
    id: "fedus2021",
    title: "Switch Transformers: Scaling to Trillion Parameter Models with Simple and Efficient Sparsity",
    authors: "William Fedus、Barret Zoph、Noam Shazeer",
    year: "2021（v3 2022-06-16）",
    url: "https://arxiv.org/abs/2101.03961",
    kind: "论文",
    status: "verified",
    checked: CHECKED,
    use: "稀疏专家路由与负载均衡辅助损失",
    supports:
      "Top-1 路由；专家输出乘以路由概率 p_i 使 router 可微；辅助损失 α·N·Σ f_i P_i（f_i 为分到专家 i 的 token 比例，不可微；P_i 为平均路由概率），均匀路由时取最小，α = 10⁻²（论文第 2.2 节）。",
    ours: "本项目默认 Top-2 并在选择后重新归一化；f_e 按 N·k 个分配槽位归一化，使 Top-k 下 Σf_e = 1；可训练 Top-1 使用 raw 路由（保留原始概率）。",
  },
  {
    id: "geiping2025",
    title: "Scaling up Test-Time Compute with Latent Reasoning: A Recurrent Depth Approach",
    authors: "Jonas Geiping 等 9 人",
    year: "2025（v1 2025-02-07）",
    url: "https://arxiv.org/abs/2502.05171",
    kind: "论文",
    status: "partial",
    checked: CHECKED,
    use: "循环深度（在隐空间反复应用循环块）扩展测试时计算的研究方向",
    supports: "摘要：模型在隐空间迭代一个循环块，可在测试时展开到任意深度，不需要生成更多 token 就能增加计算量。",
    ours: "Prelude / Core / Coda 的命名与本项目的门控更新是本项目的教学实现选择；摘要页未给出这些细节，课程中不把它们归于该论文。",
  },
  {
    id: "glm54",
    title: "Toward Generalized Coding with Our First Loop Transformer（GLM-5.4 官方技术博客）",
    authors: "Z.ai",
    year: "未注明",
    url: "https://z.ai/blog/glm-5.4",
    kind: "官方博客",
    status: "title-only",
    checked: CHECKED,
    use: "项目选题的启发来源：官方称其为第一个 Loop Transformer",
    supports: "只取得页面标题；正文由脚本渲染，抓取时没有正文内容，因此没有核验任何架构细节、参数量或跑分。",
    ours: "LoopLab 是基于公开通用原理的架构原理级复现，不声称复刻 GLM-5.4 的私有训练代码、权重或性能；不据此推测其他闭源模型的内部设计。",
  },
  {
    id: "su2021rope",
    title: "RoFormer: Enhanced Transformer with Rotary Position Embedding",
    authors: "Jianlin Su 等 6 人",
    year: "2021（修订 2023-11-08）",
    url: "https://arxiv.org/abs/2104.09864",
    kind: "论文",
    status: "verified",
    checked: CHECKED,
    use: "RoPE 旋转位置编码",
    supports: "用旋转矩阵编码绝对位置，使注意力内积只依赖相对位置。",
    ours: "本项目采用原文的相邻两维成对旋转；一些开源实现用前后两半配对（rotate_half），数值不同但性质相同。",
  },
  {
    id: "zhang2019rms",
    title: "Root Mean Square Layer Normalization",
    authors: "Biao Zhang、Rico Sennrich",
    year: "2019",
    url: "https://arxiv.org/abs/1910.07467",
    kind: "论文",
    status: "verified",
    checked: CHECKED,
    use: "RMSNorm",
    supports: "只用均方根做归一化，去掉 LayerNorm 的减均值（重新居中）步骤。",
    ours: "本项目的 RMSNorm 带长度 d 的可学习增益、ε = 1e−6。",
  },
  {
    id: "shazeer2020glu",
    title: "GLU Variants Improve Transformer",
    authors: "Noam Shazeer",
    year: "2020",
    url: "https://arxiv.org/abs/2002.05202",
    kind: "论文",
    status: "partial",
    checked: CHECKED,
    use: "SwiGLU 前馈网络",
    supports: "摘要：把 GLU 中的 sigmoid 换成其他非线性函数的变体可以改进 Transformer 的前馈层。",
    ours: "专家与稠密 FFN 统一使用 W_d[SiLU(W_g h) ⊙ W_u h]，无 bias。",
  },
  {
    id: "pytorch-autograd",
    title: "The Fundamentals of Autograd",
    authors: "PyTorch Tutorials",
    year: "2.15 文档",
    url: "https://docs.pytorch.org/tutorials/beginner/introyt/autogradyt_tutorial.html",
    kind: "官方文档",
    status: "verified",
    checked: CHECKED,
    use: "Autograd、计算图与梯度累加",
    supports: "Autograd 通过记录运算构建计算图；每次 backward() 的梯度会累加到 .grad，因此每步需要 zero_grad()。",
  },
  {
    id: "karpathy-gpt",
    title: "Let's build GPT: from scratch, in code, spelled out.",
    authors: "Andrej Karpathy",
    year: "2023",
    url: "https://www.youtube.com/watch?v=kCc8FmEb1nY",
    kind: "视频",
    status: "verified",
    checked: CHECKED,
    use: "从 Bigram 到 GPT 的逐步实现思路",
    supports: "视频标题与频道已核验；课程只借鉴其“从最小可运行模型逐步加组件”的教学顺序。",
  },
];

export const refById = (id: string) => REFERENCES.find((r) => r.id === id);

export const GLOSSARY: { term: string; en: string; def: string }[] = [
  { term: "张量", en: "Tensor", def: "带形状的多维数组；本课程统一用 B、N、d 等符号标注形状。" },
  { term: "广播", en: "Broadcasting", def: "形状从尾部对齐，每一维要么相等、要么其中一方为 1，为 1 的一方被复制扩展。" },
  { term: "计算图", en: "Computational graph", def: "前向计算中每个运算是一个节点；反向传播沿图逆序应用链式法则。" },
  { term: "对数几率", en: "Logits", def: "Softmax 之前的未归一化分数。" },
  { term: "交叉熵", en: "Cross entropy", def: "正确类别的负对数概率，CE = logsumexp(z) − z_y。" },
  { term: "困惑度", en: "Perplexity", def: "平均交叉熵（以 e 为底）的指数。" },
  { term: "因果掩码", en: "Causal mask", def: "把 j > i 的注意力分数设为 −∞，使位置 i 只能看到自己和之前的位置。" },
  { term: "多头注意力", en: "Multi-head attention", def: "把隐藏维度拆成 h 份并行做注意力再拼接，参数量仍为 4d²。" },
  { term: "旋转位置编码", en: "RoPE", def: "按位置旋转 Q、K 的成对维度，使内积只依赖相对位置。" },
  { term: "均方根归一化", en: "RMSNorm", def: "按均方根缩放、不减均值的归一化，参数为长度 d 的增益。" },
  { term: "门控线性单元", en: "SwiGLU", def: "W_d[SiLU(W_g h) ⊙ W_u h]，本项目的专家与稠密 FFN 结构。" },
  { term: "专家混合", en: "Mixture of Experts（MoE）", def: "每个 token 只经过 router 选出的 k 个专家，参数多但单 token 计算少。" },
  { term: "路由器", en: "Router", def: "给每个专家打分的线性层 W_r，参数量 dE。" },
  { term: "负载均衡损失", en: "Load-balancing loss", def: "E·Σ f_e p̄_e，鼓励 token 在专家之间均匀分布，均匀时为 1。" },
  { term: "参数共享", en: "Weight sharing", def: "同一组参数在多处使用；计数只算一次，梯度把每处贡献相加。" },
  { term: "循环核心", en: "Loop core", def: "被反复调用 T 次的同一组 Block，记作 R_θ。" },
  { term: "门控更新", en: "Gated update", def: "S_{r+1} = S_r + β_r(Ŝ_{r+1} − S_r)，β_r 是逐 token 标量。" },
  { term: "有效深度", en: "Effective depth", def: "一次前向执行的 Block 次数 L_eff = Prelude + Core·T + Coda。" },
  { term: "消融实验", en: "Ablation", def: "去掉或替换一个组件、保持其余条件可比，观察结果变化。" },
  { term: "预算匹配", en: "Budget matching", def: "让对照组在数据量、参数量或计算量之一上近似相等，并报告匹配误差。" },
];
