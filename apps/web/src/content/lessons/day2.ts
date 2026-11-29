import type { Lesson } from "../types";

export const day2: Lesson = {
  id: "day2",
  day: 2,
  c: "l3",
  eyebrow: "DAY 2 · LANGUAGE MODELING",
  title: "自回归语言建模：Tokenization、Softmax 与交叉熵",
  short: "自回归语言建模",
  summary:
    "把文本变成整数序列，把“下一个 token 是什么”变成分类问题。推导 Softmax 与交叉熵，理解它们的梯度为什么如此简单，再训练一个 Bigram 语言模型并从中采样。",
  minutes: 240,
  prerequisites: ["Day 1：训练循环与 Autograd", "对数与条件概率（预备模块）"],
  goals: [
    "写出自回归分解 $p(x_{1:N})=\\prod_t p(x_t\\mid x_{<t})$，并说明它不需要任何独立性假设。",
    "实现可逆的字符级 Tokenizer，并解释真实 LLM 为什么用子词切分。",
    "推导稳定 Softmax 与交叉熵，证明 $\\partial\\,\\mathrm{CE}/\\partial z=\\operatorname{softmax}(z)-\\mathrm{onehot}(y)$。",
    "理解 Embedding 是“按下标取矩阵的一行”，logits 是“未归一化的分数”。",
    "训练 Bigram LM，用困惑度衡量它，并做温度采样。",
  ],
  deliverable: "小型 Bigram LM：数据集、训练、生成，验证损失低于均匀分布的 log V。",
  sections: [
    {
      stage: "intuition",
      title: "语言模型就是一个不断做选择题的分类器",
      blocks: [
        {
          kind: "p",
          text: "给定前文，模型要在词表的 $V$ 个选项里给出一个概率分布。训练时我们知道正确答案，就用“正确答案拿到的概率”的负对数作为惩罚：给正确答案 0.9 的概率，惩罚约 0.105；只给 0.01，惩罚约 4.6。",
        },
        {
          kind: "predict",
          id: "d2-p1",
          question: "一个完全没训练的模型对 $V=64$ 个字符给出均匀分布。它的交叉熵约是多少？",
          options: ["0", "1", "$\\log 64\\approx 4.16$", "64"],
          correct: 2,
          explain:
            "每个字符概率都是 $1/64$，$-\\log(1/64)=\\log 64\\approx4.16$。这是任何训练曲线的起点参照：损失低于 $\\log V$ 才说明学到了东西。",
        },
      ],
    },
    {
      stage: "math",
      title: "Softmax、交叉熵与它们的梯度",
      blocks: [
        {
          kind: "math",
          label: "EQ.2-1",
          tex: "p(x_1,\\dots,x_N)=\\prod_{t=1}^{N}p(x_t\\mid x_{<t}),\\qquad \\mathcal L=-\\frac1N\\sum_t\\log p_\\theta(x_t\\mid x_{<t})",
        },
        {
          kind: "math",
          label: "EQ.2-2",
          tex: "\\operatorname{softmax}(z)_i=\\frac{e^{z_i-m}}{\\sum_j e^{z_j-m}},\\;m=\\max_j z_j,\\qquad \\mathrm{CE}(z,y)=\\log\\sum_j e^{z_j}-z_y",
        },
        {
          kind: "drill",
          id: "d2-grad",
          type: "derive",
          title: "推导：交叉熵对 logits 的梯度",
          prompt: "证明 $\\partial\\,\\mathrm{CE}/\\partial z_i=p_i-\\mathbb 1[i=y]$，其中 $p=\\operatorname{softmax}(z)$。",
          hints: [
            "分两项求导：$\\log\\sum_j e^{z_j}$ 和 $-z_y$。",
            "$\\frac{\\partial}{\\partial z_i}\\log\\sum_j e^{z_j}=\\frac{e^{z_i}}{\\sum_j e^{z_j}}$。",
          ],
          answer: [
            {
              kind: "math",
              tex: "\\frac{\\partial\\,\\mathrm{CE}}{\\partial z_i}=\\frac{e^{z_i}}{\\sum_j e^{z_j}}-\\mathbb 1[i=y]=p_i-\\mathbb 1[i=y]",
            },
            {
              kind: "p",
              text: "梯度之和为 0：增大正确类别的 logit、按概率比例压低其他类别。正确类别概率越接近 1，梯度越小。Softmax 实验室的最后一列就是这个梯度。",
            },
          ],
        },
        {
          kind: "p",
          text: "**Bigram** 额外做了马尔可夫假设 $p(x_t\\mid x_{<t})\\approx p(x_t\\mid x_{t-1})$，参数就是一张 $V\\times V$ 的 logits 表：第 $i$ 行是“上一个字符为 $i$”时下一个字符的分数。**困惑度** $\\mathrm{PPL}=e^{\\mathcal L}$ 可以理解为模型平均在多少个等可能的选项之间犹豫。",
        },
        {
          kind: "drill",
          id: "d2-temp",
          type: "explain",
          title: "解释：温度 τ 对采样的影响",
          prompt: "采样时用 $\\operatorname{softmax}(z/\\tau)$。说明 $\\tau\\to0$ 与 $\\tau\\to\\infty$ 时分布分别趋向什么。",
          hints: ["$z/\\tau$ 放大还是缩小了 logits 之间的差距？"],
          answer: [
            {
              kind: "p",
              text: "$\\tau\\to0$：差距被放大，分布趋向 one-hot（贪心取最大）；$\\tau\\to\\infty$：差距被压平，分布趋向均匀。训练时 $\\tau=1$；温度只改变采样，不改变模型。",
            },
          ],
        },
      ],
    },
    {
      stage: "shapes",
      blocks: [
        {
          kind: "shapes",
          caption: "Bigram：词表 V，batch B，上下文 N。",
          rows: [
            { name: "idx, targets", shape: "(B, N)", note: "整数 token；`targets = idx` 右移一位" },
            { name: "table.weight", shape: "(V, V)", note: "`nn.Embedding(V, V)`，参数量 $V^2$" },
            { name: "logits", shape: "(B, N, V)", note: "按下标取表中的一行" },
            { name: "logits.view(B·N, V)", shape: "(B·N, V)", note: "`F.cross_entropy` 需要（样本，类别）" },
            { name: "loss", shape: "()", note: "所有位置的平均 −log p" },
          ],
        },
      ],
    },
    {
      stage: "code",
      blocks: [
        {
          kind: "pair",
          left: [
            { kind: "code", title: "字符级 Tokenizer", source: { py: "python/src/looplab/tokenizer.py", region: "char_tokenizer" } },
            { kind: "code", title: "稳定 Softmax 与交叉熵", source: { py: "python/src/looplab/functional.py", region: "stable_softmax" } },
          ],
          right: [
            { kind: "code", title: "Bigram LM", source: { py: "python/src/looplab/bigram.py", region: "bigram" } },
            { kind: "code", title: "语料数据集（窗口采样）", source: { py: "python/src/looplab/data.py", region: "corpus_dataset" } },
          ],
        },
        {
          kind: "note",
          title: "为什么第一阶段用字符级",
          text: "字符级词表小（本项目 tiny 语料共 354 种字符）、可完全读懂、没有切分歧义。真实 LLM 用 BPE 等子词切分，词表通常数万，序列更短、每个 token 信息更多；模型部分的代码完全不变。",
        },
      ],
    },
    {
      stage: "lab",
      blocks: [
        {
          kind: "p",
          text: "把 logits 设成全部相等，确认 CE = log V；再载入极端输入，对照朴素实现的溢出。拖动温度，观察概率条如何变尖或变平。",
        },
        { kind: "lab", id: "softmax" },
      ],
    },
    {
      stage: "implement",
      blocks: [
        {
          kind: "p",
          text: "完成 `python/exercises/day2_bigram.py`：`encode / decode`、`get_batch`（右移一位的 x / y）、`BigramLM.forward` 与 `generate`。训练 300 步后验证损失必须低于 $\\log V$。",
        },
        {
          kind: "drill",
          id: "d2-batch",
          type: "implement",
          title: "实现：从长序列中采样一个批次",
          prompt:
            "给定一维 token 张量 `data` 与上下文长度 `N`，随机取 `B` 个起点，返回 `x, y`，形状都是 `(B, N)`，且 `y[b, t] = x[b, t+1]` 的原文位置。",
          hints: ["起点范围是 `[0, len(data) − N − 1)`。", "`y` 就是从起点 + 1 开始的同长度窗口。"],
          answer: [
            {
              kind: "code",
              source: {
                text: "starts = torch.randint(0, len(data) - N - 1, (B,), generator=g)\nx = torch.stack([data[s : s + N] for s in starts.tolist()])\ny = torch.stack([data[s + 1 : s + N + 1] for s in starts.tolist()])",
              },
            },
          ],
        },
      ],
    },
    {
      stage: "verify",
      blocks: [
        { kind: "code", lang: "bash", title: "运行", source: { text: "cd python\nuv run pytest exercises -k day2 -q" } },
        {
          kind: "p",
          text: "验收：Tokenizer 往返 `decode(encode(s)) == s`；`get_batch` 的 `y` 恰好是 `x` 右移一位；训练后验证损失 < $\\log V$；生成长度正确且只包含词表内字符。",
        },
      ],
    },
  ],
  mistakes: [
    {
      myth: "先 softmax 再对概率取 log 再算 NLL，和 cross_entropy 一样。",
      fact: "数学上相同，数值上不同：分开算会在概率接近 0 时得到 log(0) = −∞。F.cross_entropy 内部用 logsumexp。",
    },
    { myth: "logits 就是概率。", fact: "logits 是未归一化分数，可以为负、和不为 1；softmax 之后才是概率。" },
    {
      myth: "困惑度低就说明生成质量好。",
      fact: "困惑度衡量对验证集的平均不确定性，小语料上过拟合也能让训练集困惑度很低，要看验证集与样本。",
    },
  ],
  criteria: [
    { id: "ar", text: "写出自回归分解，并区分它与 Bigram 的马尔可夫假设。" },
    { id: "ce-grad", text: "推导交叉熵对 logits 的梯度 p − onehot。" },
    { id: "bigram", text: "Bigram LM 训练后验证损失低于 log V，并能采样。" },
    { id: "ppl", text: "能把损失换算成困惑度并解释其含义。" },
  ],
  exercise: {
    file: "python/exercises/day2_bigram.py",
    test: "python/exercises/tests/test_day2.py",
    command: "uv run pytest exercises -k day2",
  },
  references: ["karpathy-gpt", "vaswani2017"],
};
