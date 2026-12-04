import type { Lesson } from "../types";

export const day6: Lesson = {
  id: "day6",
  day: 6,
  c: "l5",
  eyebrow: "DAY 6 · LOOP-MOE",
  title: "Loop-MoE：组装、训练、生成与调试",
  short: "Loop-MoE",
  summary:
    "把 Prelude、共享的 Loop Core 与 Coda 组装成一个可训练的 Decoder-only 语言模型：核对参数公式与 PyTorch 实际计数，跑通训练循环、checkpoint 保存恢复与自回归生成，并学会定位最常见的几类故障。",
  minutes: 240,
  prerequisites: ["Day 3–5 全部内容"],
  goals: [
    "写出 $P_{\\text{block}}=4d^2+3Edf+dE+2d$ 与 $P=Vd+4P_{\\text{block}}+T(2d+1)+d$，推导参考配置的 8,396,034。",
    "区分总参数、单次激活参数、执行量、两类 FLOPs 估算与理论容量。",
    "实现训练循环：负载均衡辅助损失、梯度裁剪、学习率预热与余弦衰减、验证评估。",
    "实现 checkpoint 保存 / 恢复，并验证恢复后 logits 完全一致、训练可确定性地继续。",
    "实现温度与 Top-K 采样的自回归生成。",
  ],
  deliverable: "可训练的微型 Loop-MoE LM：前向、反向、优化、checkpoint round-trip、生成全部有测试。",
  sections: [
    {
      stage: "intuition",
      title: "把零件装成整机，再学会读仪表",
      blocks: [
        {
          kind: "p",
          text: "到这一步所有零件都有了。组装的难点不在新公式，而在**一致性**：参数怎么数、哪些参数共享、哪些损失项加在一起、训练中断后怎么无缝继续、生成时上下文怎么截断。每一项都要有测试，而不是“看起来能跑”。",
        },
        { kind: "item", id: "d6-p1" },
      ],
    },
    {
      stage: "math",
      title: "参数、执行量与预算口径",
      blocks: [
        {
          kind: "math",
          label: "EQ.6-1",
          tex: "P_{\\text{block}}=\\underbrace{4d^2}_{\\text{Attn}}+\\underbrace{3Edf}_{\\text{experts}}+\\underbrace{dE}_{\\text{router}}+\\underbrace{2d}_{\\text{norms}}=262{,}144+1{,}572{,}864+1{,}024+512=1{,}836{,}544",
        },
        { kind: "math", label: "EQ.6-2", tex: "P=Vd+4P_{\\text{block}}+T(2d+1)+d=1{,}048{,}576+7{,}346{,}176+1{,}026+256=8{,}396{,}034" },
        {
          kind: "math",
          label: "EQ.6-3",
          tex: "L_{\\text{eff}}=1+2T+1=6,\\qquad \\mathcal L=\\mathcal L_{\\text{LM}}+0.01\\cdot\\overline{L_{\\text{balance}}}",
        },
        {
          kind: "p",
          text: "四个独立 Block（Prelude 1、Core 2、Coda 1）都是 MoE；Core 的两个 Block 每轮复用，所以有 $1+2\\cdot2+1=6$ 次 Block 执行、6 次 MoE 执行。负载均衡损失在每次执行内使用有效位置，再对这 6 次执行取平均。专家仍处理 PAD。注意区分：",
        },
        {
          kind: "table",
          caption: "参考配置的各种“大小”（N = 512，bf16 KV）",
          head: ["量", "含义", "参考值"],
          rows: [
            ["总参数", "去重后的可训练参数", "8,396,034"],
            ["每次 Block 执行的激活参数", "$4d^2+3kdf+dE+2d$（只算 k 个专家）", "1,050,112"],
            ["每 token 执行参数量", "6 次执行累计 + 门控 + 归一化 + LM Head", "≈ 7.35M"],
            [
              "前向注意力打分与 AV",
              "每次 Block 执行、每个处理位置为完整矩阵 $4dN$ 或理想因果 $2d(N+1)$，取本次输入长度 $N$",
              "262,144 / 131,328 FLOPs",
            ],
            [
              "理论 KV Cache / 位置",
              "每次 Block 执行一份 K、V，合计 $2\\cdot d\\cdot L_{\\text{eff}}$ 个数。当前生成无缓存",
              "6 KiB（bf16）",
            ],
            ["理论 Adam 训练状态", "参数、梯度与两个 fp32 矩共 16 B/参数，另有激活与临时开销", "约 128 MiB"],
            ["硬件 FLOPs 与显存", "Profiler 的部分算子 FLOPs 也由公式估算", "未测"],
          ],
        },
        {
          kind: "p",
          text: "每个处理位置的前向矩阵乘法估算为 $L_{\\text{eff}}[8d^2+2dE+6kdf+A(N)]+2dT I_{\\text{learned}}+2Vd$。稠密 FFN 用 $6df$ 替换 router 与专家项。固定门控不计投影，β = 0 时也执行核心来计算候选状态。每步训练估算约为每位置前向的 3 倍，再乘 $B\\cdot N$，包括 PAD。",
        },
        {
          kind: "drill",
          id: "d6-count",
          type: "derive",
          title: "推导：T 从 2 增加到 4，哪些量变了",
          prompt: "分别回答总参数、L_eff、每 token 训练 FLOPs、KV Cache 的变化。",
          hints: ["共享 Block 不随 T 重复计数，门控随 T 增加。", "执行量与 KV 都随 $L_{\\text{eff}}$ 线性变化。"],
          answer: [
            {
              kind: "p",
              text: "总参数只多两组门控 $2(2d+1)=1{,}026$。$L_{\\text{eff}}$ 从 6 变成 10，Block 算量和理论 KV Cache 容量按 10/6 增长。前向门控投影多 $4d$ FLOPs / 位置，LM Head 开销相同。同深度不共享对照要多 4 个独立 Block（约 7.35M 参数）。",
            },
          ],
        },
        { kind: "item", id: "d6-transfer" },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "LoopLM 一次前向。",
          rows: [
            { name: "idx", shape: "(B, N)", note: "token 下标" },
            { name: "embed(idx)", shape: "(B, N, d)", note: "$E[X]$" },
            { name: "prelude → S₀", shape: "(B, N, d)", note: "$P_\\alpha$" },
            { name: "loop → S_T", shape: "(B, N, d)", note: "Core × T + 门控" },
            { name: "coda → norm", shape: "(B, N, d)", note: "$C_\\gamma$" },
            { name: "head → logits", shape: "(B, N, V)", note: "`head.weight is embed.weight`" },
            { name: "routes", shape: "6 条记录", note: "每次 MoE 执行一条：prelude.0、core.0、core.1、core.0、core.1、coda.0" },
          ],
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "code",
          title: "LoopLM（摘自 python/src/looplab/model.py）",
          source: { py: "python/src/looplab/model.py", region: "language_model" },
        },
        {
          kind: "pair",
          left: [
            { kind: "code", title: "参数计数公式", source: { py: "python/src/looplab/config.py", region: "count_formula" } },
            { kind: "code", title: "自回归生成", source: { py: "python/src/looplab/model.py", region: "generate" } },
          ],
          right: [{ kind: "code", title: "训练循环", source: { py: "python/src/looplab/train.py", region: "train_loop" } }],
        },
        {
          kind: "note",
          title: "调试清单",
          text: "① 初始损失应接近 $\\log V$（否则检查初始化与目标错位）；② 只用一个 batch 反复训练，损失应能降到接近 0（否则检查梯度是否流到参数）；③ 梯度范数突增时看学习率与裁剪；④ 某个专家负载长期为 0 时检查 router 初始化与负载均衡系数；⑤ 生成乱码但损失正常时检查 tokenizer 是否与训练时一致。",
        },
        { kind: "item", id: "d6-generate-order" },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "载入参考配置，核对 8,396,034；把 T 改成 4，对照上面的推导；关掉 Embedding 共享，看 LM Head 的参数出现在分解表里。",
        },
        { kind: "lab", id: "architecture" },
        { kind: "item", id: "d6-experts-pee" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "完成 `python/exercises/day6_model.py`：用前几课自己写的模块组装 `LoopLM`，实现 `train_step`（含负载均衡项与梯度裁剪）、`save / load` 与 `generate`。练习检查保存后重建模型的 logits。CLI 的 V2 恢复还校验数据与完整训练计划，并恢复优化器、步号及 RNG。",
        },
        {
          kind: "code",
          lang: "bash",
          title: "CPU smoke：暂停、按原计划恢复、生成",
          source: {
            text: 'cd python\nuv run looplab train --preset tiny --task corpus --device cpu --steps 12 --batch-size 4 --stop-after 6 --out runs/lesson-day6\nuv run looplab train --preset tiny --task corpus --device cpu --steps 12 --batch-size 4 --resume runs/lesson-day6/model.pt --out runs/lesson-day6\nuv run looplab generate --checkpoint runs/lesson-day6/model.pt --prompt "注意力" --max-new 16',
          },
        },
        {
          kind: "drill",
          id: "d6-ckpt",
          type: "explain",
          title: "解释：checkpoint 里为什么要存数据采样器的状态",
          prompt: "只保存模型和优化器状态，恢复训练后会有什么问题？",
          hints: ["恢复后的下一个 batch 从哪里来？"],
          answer: [
            {
              kind: "p",
              text: "数据采样器会从种子重新开始，前几百步见过的 batch 会被重复使用，训练轨迹与不中断时不同，无法复现。本项目把 `torch.Generator` 的状态和全局 RNG 状态都存进 checkpoint，测试 `test_resume_continues_deterministically` 验证恢复后的损失序列与一次跑完的完全一致。",
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        { kind: "code", title: "验收测试（摘自 python/tests/test_train.py）", source: { py: "python/tests/test_train.py" } },
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: { text: "cd python\nuv run pytest tests/test_train.py tests/test_loop.py -q\nuv run pytest exercises -k day6 -q" },
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "sum(p.numel() for p in model.parameters()) 会把共享的 Embedding 算两次。",
      fact: "parameters() 对同一个 Parameter 去重；手写遍历 named_modules 再求和才会重复计数。",
    },
    { myth: "参数量就代表计算量。", fact: "循环模型参数少、执行多；MoE 参数多、每 token 激活少。预算必须分开报告。" },
    { myth: "负载均衡损失只加在最后一层。", fact: "每次 MoE 执行（层 × 轮）都要统计，本项目取平均后乘以 0.01。" },
    { myth: "恢复训练只需要加载模型权重。", fact: "还要优化器状态、步数、学习率调度位置与采样器 RNG，否则无法复现。" },
  ],
  criteria: [
    { id: "count", text: "手算 8,396,034，并与 PyTorch 实际计数一致。" },
    { id: "budget", text: "区分总参数、激活参数、执行量、理论 KV Cache 与训练状态预算。当前生成逐步重算完整前缀。" },
    { id: "train", text: "训练循环、梯度裁剪与负载均衡项实现正确，损失下降。" },
    { id: "ckpt", text: "练习的 checkpoint round-trip 后 logits 一致。理解 CLI 恢复如何沿用原实验计划。" },
    { id: "gen", text: "实现带温度与 Top-K 的自回归生成。" },
  ],
  exercise: {
    file: "python/exercises/day6_model.py",
    test: "python/exercises/tests/test_day6.py",
    command: "uv run pytest exercises -k day6",
  },
  references: ["fedus2021", "geiping2025", "vaswani2017"],
};
