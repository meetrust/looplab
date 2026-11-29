import type { Lesson } from "../types";

export const day7: Lesson = {
  id: "day7",
  day: 7,
  c: "l6",
  eyebrow: "DAY 7 · RESEARCH",
  title: "科研实验：2×2 消融、预算匹配与结果解释",
  short: "科研实验",
  summary:
    "设计一个能回答问题的对照实验：{稠密，MoE} × {堆叠，循环} 四组，在同数据量、近似同参数量或近似同训练 FLOPs 下比较，用多个随机种子估计方差，在未见长度上测试泛化，并如实报告包括负结果在内的发现。",
  minutes: 240,
  prerequisites: ["Day 6：可训练的 Loop-MoE"],
  goals: [
    "说明三种预算匹配各自回答什么问题，以及为什么不能同时严格相等。",
    "为每组计算匹配误差 $(x-x_{\\text{ref}})/x_{\\text{ref}}$ 并写进报告。",
    "用多个随机种子报告均值与标准差，不把单次运行的差异当结论。",
    "设计确定性合成推理任务，在训练中未出现的长度上评估泛化。",
    "导入真实实验 JSON，结合损失、路由负载与门控分布解释结果；接受负结果。",
  ],
  deliverable: "一份实验报告：配置、命令、预算与误差、多种子结果、泛化表、解释与局限；并能不看参考答案重建核心模块。",
  sections: [
    {
      stage: "intuition",
      title: "对照实验要先回答“和什么比”",
      blocks: [
        {
          kind: "p",
          text: "“Loop-MoE 比 Transformer 好吗？”这个问题没法直接回答。要先确定比较的口径：给同样多的**数据**？同样多的**参数**（存储成本）？还是同样多的**计算**（训练成本）？循环模型参数少、计算多，MoE 参数多、计算少——口径不同，结论可能相反。",
        },
        {
          kind: "predict",
          id: "d7-p1",
          question: "在“近似同参数量”的匹配下，四组中哪一组每个 token 的训练计算量最大？",
          options: ["A · Dense", "B · MoE", "C · Loop Dense", "四组相同"],
          correct: 2,
          explain:
            "同参数量时，循环模型的 Block 被执行更多次（$L_{\\text{eff}}=6$ 对比堆叠的 4），而 MoE 每 token 只激活 k 个专家。所以 C 的执行量最大。导入真实数据后看汇总表的“训练 FLOPs”列验证。",
        },
      ],
    },
    {
      stage: "math",
      title: "实验设计与统计口径",
      blocks: [
        {
          kind: "table",
          caption: "四组架构（tiny：d = 64，E = 4，k = 2；循环组 Prelude 1 · Core 2 · Coda 1 · T = 2）",
          head: ["组", "FFN", "结构", "门控"],
          rows: [
            ["A · Dense", "稠密 SwiGLU", "4 层堆叠，T = 1", "无（β ≡ 1）"],
            ["B · MoE", "Top-2 MoE", "4 层堆叠，T = 1", "无（β ≡ 1）"],
            ["C · Loop Dense", "稠密 SwiGLU", "1 + 2 × 2 + 1", "逐轮可训练"],
            ["D · Loop-MoE", "Top-2 MoE", "1 + 2 × 2 + 1", "逐轮可训练"],
          ],
        },
        {
          kind: "math",
          label: "EQ.7-1",
          tex: "\\varepsilon_{\\text{match}}=\\frac{x-x_{\\text{ref}}}{x_{\\text{ref}}},\\qquad x\\in\\{P_{\\text{total}},\\;\\text{FLOPs}_{\\text{train/token}}\\},\\qquad \\text{ref}=\\text{D}",
        },
        {
          kind: "p",
          text: "匹配做法：以 D 为参照，只调整其余各组的中间维度 $f$（步长 8），取使 $|\\varepsilon|$ 最小的值。数据量在所有组之间严格相同（同种子、同批次）。门控是额外变量：A、B 没有门控，C、D 有；如果要单独研究门控，再加一组“固定 β = 1 的循环模型”。",
        },
        {
          kind: "math",
          label: "EQ.7-2",
          tex: "\\bar x=\\frac1S\\sum_{s=1}^{S}x_s,\\qquad \\hat\\sigma=\\sqrt{\\frac{1}{S-1}\\sum_s (x_s-\\bar x)^2}",
        },
        {
          kind: "drill",
          id: "d7-seeds",
          type: "explain",
          title: "解释：两组均值相差 0.02，能说明谁更好吗",
          prompt: "A 组验证损失 0.20 ± 0.04，D 组 0.22 ± 0.03（两个种子）。你会怎么写结论？",
          hints: ["差异与标准差相比是大还是小？", "两个种子能估计方差吗？"],
          answer: [
            {
              kind: "p",
              text: "差异远小于种子间的波动，结论只能是“在这个 tiny 设置下没有观察到可分辨的差异”。两个种子对方差的估计本身也很粗；要下结论应增加种子数、训练步数或模型规模，并报告置信区间。这正是负结果的价值：它告诉你这个设置不足以区分这些架构。",
            },
          ],
        },
        {
          kind: "p",
          text: "**泛化任务**：变量追踪 `a=7;b=a;c=b;c?` → `7`，训练时跳数 1–4，测试跳数 2、4（分布内）与 5、6、8（分布外）。评估用 teacher-forced exact match：答案与结束符的每个位置 argmax 都正确才算对。",
        },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "实验结果交换格式（fixtures/schema/experiment-bundle.schema.json，Zod 定义导出）。",
          rows: [
            { name: "runs[i].config", shape: "对象", note: "d、heads、T、E、k、f、gate……" },
            { name: "runs[i].params", shape: "total、executedPerToken", note: "PyTorch 实际计数 + 执行量" },
            { name: "runs[i].budget", shape: "matchMode、matchError", note: "匹配方式与相对误差" },
            { name: "runs[i].curves", shape: "等长数组", note: "step、trainLoss、valLoss（未评估处为 null）、gradNorm" },
            { name: "runs[i].final.lengthEval", shape: "数组", note: "每个长度的准确率与是否分布内" },
            { name: "runs[i].routing / gates", shape: "对象或 null", note: "稠密模型没有路由；无可训练门控时没有门控统计" },
            { name: "synthetic", shape: "布尔", note: "true 时界面醒目标注“合成演示数据”" },
          ],
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "code",
          title: "预算匹配（摘自 python/src/looplab/ablation.py）",
          source: { py: "python/src/looplab/ablation.py", region: "budget_match" },
        },
        {
          kind: "code",
          lang: "bash",
          title: "运行一组消融并导出",
          source: {
            text: "cd python\nuv run looplab ablate --task vartrack --match params --seeds 0 1 --steps 300 --context 48 \\\n    --out runs/ablation-vartrack-params.json\n# 其他口径\nuv run looplab ablate --task vartrack --match flops --seeds 0 1 2 --out runs/flops.json\nuv run looplab ablate --task parens  --match data  --seeds 0 1 2 --out runs/parens.json",
          },
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "点击“载入仓库内置的真实 smoke 运行结果”。这份 JSON 是在本项目的沙箱 CPU 上真实运行得到的（8 组，每组 300 步），规模很小，只用来练习读图与写结论，不是性能跑分。",
        },
        { kind: "lab", id: "ablation" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "完成 `python/exercises/day7_ablation.py` 的 `match_variant`（给定参照值，搜索使误差最小的 f），然后用你自己 Day 6 的模型跑一组消融，按 `python/exercises/day7_report.md` 的模板写报告。",
        },
        {
          kind: "drill",
          id: "d7-report",
          type: "implement",
          title: "实现：报告里的“局限”一节应写什么",
          prompt: "列出至少四条本次 tiny 消融的局限。",
          hints: ["规模、步数、种子数。", "任务是否能代表语言建模？", "哪些指标是估算、哪些未测？"],
          answer: [
            {
              kind: "list",
              items: [
                "模型 d = 64、300 步，远未收敛，结论不能外推到大规模。",
                "只有 2 个种子，方差估计粗糙。",
                "合成任务只测变量追踪，不代表自然语言建模能力。",
                "FLOPs 是只计矩阵乘法的估算，吞吐量在共享 CPU 上测得，波动大；显存未测。",
                "A、B 没有门控而 C、D 有，门控是额外变量，未单独消融。",
              ],
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        {
          kind: "p",
          text: "验收分两部分：① 报告完整（命令、配置、种子、token 数、参数量、FLOPs 估算口径、设备、时长、验证损失、困惑度、专家负载、门控分布、梯度范数；未测项写“未测”）；② 在“独立复现”页闭卷重建四个关键模块并通过测试。",
        },
        {
          kind: "code",
          lang: "bash",
          title: "运行",
          source: {
            text: "cd python\nuv run pytest exercises -k day7 -q\nuv run pytest tests/test_train.py -k ablation -q   # 导出格式与共享 JSON Schema 一致",
          },
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "同参数、同 FLOPs、同数据可以同时严格满足。",
      fact: "循环与 MoE 改变的正是参数与计算的关系，一次只能严格固定一个量，其余报告误差。",
    },
    { myth: "跑一次就能比较两个架构。", fact: "种子间波动可能大于架构差异；至少多种子并报告方差。" },
    { myth: "D（Loop-MoE）应该赢，不赢说明实现有错。", fact: "不要求 D 胜出。先用测试排除实现错误，再如实报告负结果。" },
    { myth: "合成演示数据可以当作初步结果放进报告。", fact: "合成数据只用于演示界面；报告里只能出现真实运行的结果，并写明规模。" },
  ],
  criteria: [
    { id: "design", text: "说出三种预算匹配各回答什么问题，并计算匹配误差。" },
    { id: "seeds", text: "用多种子均值与标准差描述结果，不过度解读。" },
    { id: "ood", text: "设计并运行未见长度泛化评估。" },
    { id: "report", text: "完成实验报告，未测项如实标注，接受负结果。" },
    { id: "rebuild", text: "不依赖参考答案重建注意力、MoE、Loop Core 与模型组装。" },
  ],
  exercise: {
    file: "python/exercises/day7_ablation.py",
    test: "python/exercises/tests/test_day7.py",
    command: "uv run pytest exercises -k day7",
  },
  references: ["fedus2021", "dehghani2018", "geiping2025"],
};
