import type { Lesson } from "../types";

export const day4: Lesson = {
  id: "day4",
  day: 4,
  c: "l4",
  eyebrow: "DAY 4 · MIXTURE OF EXPERTS",
  title: "MoE：路由、Top-K、稀疏分发与负载均衡",
  short: "MoE",
  summary:
    "把一个大 FFN 换成 E 个小专家，每个 token 只走 k 个。推导路由权重与负载均衡损失，实现真正按 token 分发的稀疏计算，并看清硬 Top-K 的不可微性对梯度意味着什么。",
  minutes: 240,
  prerequisites: ["Day 2：Softmax", "Day 3：SwiGLU 与 Block 结构"],
  goals: [
    "写出 $p=\\operatorname{softmax}(W_rh)$、$\\mathcal A=\\operatorname{TopK}(p,k)$、$g_e=p_e/\\sum_{j\\in\\mathcal A}p_j$ 与 $\\operatorname{MoE}(h)=\\sum_{e\\in\\mathcal A}g_eE_e(h)$。",
    "区分总参数（$3Edf+dE$）与每 token 激活参数（$3kdf+dE$）。",
    "实现按 token 分发：只对被选中的 (token, 专家) 计算，并与全专家参考实现做等价性测试。",
    "写出负载均衡损失 $L_{\\text{balance}}=E\\sum_e f_e\\bar p_e$，说明 $f_e$ 与 $\\bar p_e$ 的口径和可微性。",
    "解释 Top-1 + 重新归一化为什么让 router 得不到 LM 损失的梯度，以及替代策略。",
  ],
  deliverable: "稀疏 MoE Block：只计算被选中的专家，负载统计正确，与全专家参考实现数值一致。",
  sections: [
    {
      stage: "intuition",
      title: "参数多，但每个 token 只用一小部分",
      blocks: [
        {
          kind: "p",
          text: "MoE 把 FFN 拆成 $E$ 个专家，**路由器**为每个 token 选 $k$ 个。每 token 前向的矩阵乘法估算中，所选专家占 $6kdf$ FLOPs，路由投影占 $2dE$ FLOPs。代价是两个新问题：选择是离散的（不可微），以及专家可能忙闲不均。",
        },
        { kind: "item", id: "d4-p1" },
      ],
    },
    {
      stage: "math",
      title: "路由、组合与负载均衡",
      blocks: [
        {
          kind: "math",
          label: "EQ.4-1",
          tex: "p=\\operatorname{softmax}(W_rh),\\qquad \\mathcal A=\\operatorname{TopK}(p,k),\\qquad g_e=\\frac{p_e}{\\sum_{j\\in\\mathcal A}p_j}",
        },
        {
          kind: "math",
          label: "EQ.4-2",
          tex: "\\operatorname{MoE}(h)=\\sum_{e\\in\\mathcal A}g_e\\,E_e(h),\\qquad E_e(h)=W_{e,d}\\big[\\operatorname{SiLU}(W_{e,g}h)\\odot W_{e,u}h\\big]",
        },
        {
          kind: "math",
          label: "EQ.4-3",
          tex: "f_e=\\frac{\\#\\{(t,s):t\\in\\mathcal V,\\,\\mathcal A_{t,s}=e\\}}{|\\mathcal V|\\cdot k},\\qquad \\bar p_e=\\frac1{|\\mathcal V|}\\sum_{t\\in\\mathcal V}p_{t,e},\\qquad L_{\\text{balance}}=E\\sum_{e=1}^{E}f_e\\,\\bar p_e",
        },
        {
          kind: "p",
          text: "$\\mathcal V$ 是非 PAD 的有效输入位置集合。$f_e$ 是有效位置的专家分配比例，来自离散选择。$\\bar p_e$ 对相同位置的路由概率取平均并保留梯度。均匀路由时 $f_e=\\bar p_e=1/E$，损失为 1。各次 MoE 损失取平均，再乘 0.01 加到 LM 损失。实际专家分发仍按全部 $B\\cdot N\\cdot k$ 个槽位计数。",
        },
        {
          kind: "drill",
          id: "d4-top1",
          type: "derive",
          title: "推导：Top-1 重新归一化时 router 的梯度",
          prompt: "$k=1$ 且使用 renorm 时，$g_{e^*}=p_{e^*}/p_{e^*}$。求 LM 损失经由 $g$ 对 router logits 的梯度。",
          hints: ["$g_{e^*}$ 作为 $p$ 的函数是什么？", "常数对任何变量的导数是多少？"],
          answer: [
            {
              kind: "p",
              text: "$g_{e^*}\\equiv1$，与 $p$ 无关，所以 $\\partial g/\\partial z=0$：LM 损失完全不经过 router。PyTorch 中会得到约 $10^{-16}$ 量级的浮点舍入残差（测试 `test_top1_renorm_gives_router_no_lm_gradient_but_raw_does` 检查的就是这个）。",
            },
            {
              kind: "p",
              text: "替代策略：raw 模式 $g_{e^*}=p_{e^*}$（Switch Transformer 的做法：专家输出乘以路由概率），或者只依赖辅助损失训练 router。本项目可训练的 Top-1 默认使用 raw。",
            },
          ],
        },
        {
          kind: "drill",
          id: "d4-hard",
          type: "explain",
          title: "解释：Top-K 索引不可微，router 还怎么学",
          prompt: "既然 $\\mathcal A$ 是离散选择，router 的参数通过哪些路径得到梯度？",
          hints: ["看 EQ.4-2 中哪些量是 $p$ 的连续函数。", "再看 EQ.4-3 中哪一项是。"],
          answer: [
            {
              kind: "p",
              text: "两条路径：被选中专家的权重 $g_e$（$k\\ge2$ 的 renorm，或 raw 模式）以及负载均衡损失中的 $\\bar p_e$。没被选中的专家在这一步得不到来自 LM 损失的信号——这是稀疏路由的固有特性，不要用“全专家前向再遮罩”来掩盖它。",
            },
          ],
        },
        { kind: "item", id: "d4-balance" },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "M = B·N 个 token 展平后统一路由。",
          rows: [
            { name: "h", shape: "(M, d)", note: "`x.reshape(-1, d)`" },
            { name: "router.proj.weight", shape: "(E, d)", note: "参数量 $dE$" },
            { name: "probs", shape: "(M, E)", note: "每行和为 1" },
            {
              name: "indices / weights",
              shape: "(M, k)",
              note: "稳定降序 argsort 取前 k 项，再 gather 概率；精确平局先取较小专家编号，索引不可微",
            },
            { name: "flat_expert / flat_token", shape: "(M·k,)", note: "每个槽位属于哪个专家、哪个 token" },
            { name: "slots（专家 e）", shape: "(n_e,)", note: "`(flat_expert == e).nonzero()`，$\\sum_e n_e=M\\cdot k$" },
            { name: "expert(h[tokens])", shape: "(n_e, d)", note: "只对分到的 token 计算" },
            { name: "out.index_add_", shape: "(M, d)", note: "乘以 g 后累加回原位置" },
          ],
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "pair",
          left: [{ kind: "code", title: "Top-K Router + 负载均衡", source: { py: "python/src/looplab/router.py", region: "router" } }],
          right: [{ kind: "code", title: "按 token 稀疏分发", source: { py: "python/src/looplab/moe.py", region: "sparse_moe" } }],
        },
        {
          kind: "note",
          tone: "warn",
          title: "什么不算稀疏计算",
          text: "“把所有专家都算一遍再乘 0/1 掩码”在数值上等价，但计算量是 $N\\cdot E$。本项目只把它保留为 `dense_reference()`，用来测试稀疏实现的正确性，不在训练中使用。",
        },
        { kind: "item", id: "d4-dispatch-bug" },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "把 k 调到 1 并保持 renorm，读警告；切换到 raw 看权重变化。把 k 设为大于 E，看错误提示。修改某个 token 的路由分数，观察它的芯片从一个专家移动到另一个专家（位置变化动画说明分发结果的改变）。",
        },
        { kind: "lab", id: "moe" },
        { kind: "item", id: "d4-balance-pee" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "完成 `python/exercises/day4_moe.py` 的 `TopKRouter.forward` 与 `SparseMoE.forward`。测试用前向钩子统计每个专家实际收到的 token 数，必须等于路由计数，且总和为 $M\\cdot k$。",
        },
        {
          kind: "drill",
          id: "d4-impl",
          type: "implement",
          title: "实现：把 (M, k) 的路由结果展平成分发表",
          prompt: "已知 `indices` 与 `weights` 形状 `(M, k)`，写出 `flat_expert`、`flat_weight`、`flat_token` 三个长度 `M·k` 的向量。",
          hints: ["前两个直接 `reshape(-1)`。", "第 m 个 token 占据 k 个连续槽位：`arange(M)` 每个元素重复 k 次。"],
          answer: [
            {
              kind: "code",
              source: {
                text: "flat_expert = indices.reshape(-1)\nflat_weight = weights.reshape(-1)\nflat_token = torch.arange(M, device=h.device).repeat_interleave(k)",
              },
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        { kind: "code", title: "验收测试（摘自 python/tests/test_moe.py）", source: { py: "python/tests/test_moe.py" } },
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: { text: "cd python\nuv run pytest tests/test_moe.py -q\nuv run pytest exercises -k day4 -q" },
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "MoE 的参数量和计算量都按 E 倍增长。",
      fact: "总参数是 3Edf + dE，含全部专家和 router。每 token 的矩阵乘法估算是 6kdf + 2dE FLOPs，含所选专家和完整路由投影。",
    },
    {
      myth: "负载均衡损失越小越好，可以把系数调大。",
      fact: "系数过大时 router 只顾均匀、不顾任务；Switch 论文的取值是 10⁻²。均匀时损失为 1，不会降到 0。",
    },
    {
      myth: "f_e 按 token 数 N 归一化。",
      fact: "Top-k 时每个 token 占 k 个槽位，辅助负载按有效位置数乘 k 归一化，概率均值用相同有效位置。实际专家分发包含 PAD，应另行计数。",
    },
    {
      myth: "Top-1 加重新归一化可以照常训练 router。",
      fact: "唯一权重恒为 1，LM 损失对 router 的梯度为 0；改用 raw 权重或只把 Top-1 作为演示。",
    },
  ],
  criteria: [
    { id: "route", text: "写出路由、Top-K、归一化与组合四个公式，并标出可微与不可微的部分。" },
    { id: "sparse", text: "实现按 token 分发的 SparseMoE，与全专家参考实现数值一致。" },
    { id: "balance", text: "推导 L_balance 在均匀路由时等于 1，并说明 f 的归一化口径。" },
    { id: "top1", text: "解释 Top-1 + renorm 的梯度问题与 raw 替代策略。" },
  ],
  exercise: {
    file: "python/exercises/day4_moe.py",
    test: "python/exercises/tests/test_day4.py",
    command: "uv run pytest exercises -k day4",
  },
  references: ["fedus2021", "shazeer2020glu"],
};
