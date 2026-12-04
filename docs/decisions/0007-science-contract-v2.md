# 0007 · science-contract-v2 数学与计算预算

- 状态：PHASE 03-A 已由主对话独立验收。
- 继承 [ADR 0004](0004-math-contract.md) 的张量、RoPE、RMSNorm、SwiGLU、因果与精度约定。旧 ADR 保留历史公式。

## 参数与执行深度

用 $P,C,D$ 表示独立 Prelude、Core、Coda 层数，$T$ 表示轮数，$d$ 为宽度，$f$ 为专家或稠密 FFN 中间维度，$E$ 为专家数，$k$ 为每位置选中数，$V$ 为词表。$I_g$ 在 learned gate 时为 1，fixed 时为 0。

- 独立层数 $L_{ind}=P+C+D$。执行深度 $L_{eff}=P+CT+D$。
- 每块存储参数为 $4d^2+2d+3df$（Dense），或 $4d^2+2d+3Edf+dE$（MoE）。
- 总参数为 $L_{ind}P_{block}+T(2d+1)I_g+d+Vd\cdot(1\text{ if tied else }2)$。Core 的 Module 和 Parameter 每轮复用，梯度累加。Embedding 和输出投影绑定时引用同一个 Parameter。门控每轮有独立的 RMSNorm、投影和偏置。固定 $\beta=0$ 也执行候选 Core。
- 参考配置 $d=256$, $V=4096$, $P=1$, $C=2$, $D=1$, $T=2$, $E=4$, $k=2$, $f=512$，learned、tied，共 8,396,034 参数、4 个独立 Block、6 次 Block 执行。参考计数可以单独通过 CLI 核验。
- `executedPerToken` 按 Block 执行次数重复计入参数，MoE 只计所选专家和完整 router，同时计门控、最终 Norm 和输出投影。它是参数计数约定。Embedding 查表另有执行路径。
- 理论 KV Cache 字节数为 $2L_{eff}Nd$ 乘 dtype 字节数（单序列预算）。生成入口每步重新计算上下文。Adam 状态容量约定为每参数 16 字节（FP32 参数、梯度与两个 moment）；激活、分配器和工作区另计。

## 矩阵乘法估算

1 MAC 计 2 FLOPs，$N$ 为当前输入实际序列长度，$B$ 为当前输入 batch 大小。单块线性项为 $L_{linear}=8d^2+6df$（Dense），或 $8d^2+2dE+6kdf$（MoE）。每次 MoE 对 $BNk$ 个实际的 token–专家槽位执行 SwiGLU。专家接收的行数受分配影响，零行专家跳过。

| 估算器 | 每处理位置、每块注意力项 | 适用口径 |
|---|---:|---|
| `dense-matmul-v2` | $4dN$ | 当前 eager PyTorch 完整 QKᵀ 与 AV，预算匹配默认值 |
| `causal-triangular-v2` | $2d(N+1)$ | 理想三角因果计算，教学上的理论比较 |

每处理位置前向为 $L_{eff}(L_{linear}+A)+2dTI_g+2Vd$。每次成功训练更新的估算为上述值乘 $3BN$，运行总量逐步相加。3× 约计前向与反向矩阵乘法。Softmax、Norm、RoPE、SwiGLU 逐元素运算、索引、排序、分发、loss、优化器和传输均在此估算范围之外。两种估算都基于矩阵形状。CPU profiler 仅按受支持算子提供估算，墙钟与输入计数才是实际采集。

Python `estimate_budget(c, actual_n)` 和 TypeScript `estimateMatmulBudget(config, actualN, batchSize)` 要求明确长度，且 $1\le N\le\text{context}$。兼容入口使用配置上限的理论三角口径。解释当前一次步进时必须使用其实际形状。

## 路由与边界

Softmax 后严格按概率降序，精确平局依专家 ID 升序。靠近的浮点概率按实际大小比较，保留 raw / renorm 的梯度语义。硬路由索引的选择是离散的。交叉语言 float64 对照的绝对和相对容差为 $10^{-9}$，整数与 ID 精确比较。统计真实前向行数时包含 padding。

配置要求正整数维度、满足偶数头维的 $d/heads$、$1\le k\le E$、合法门控与路由模式。Prelude、Coda 允许为零。词表至少 2，连续数值须有限，固定 $\beta$ 在 [0,1]。输入要有合法的 token ID、非空 shape 和上下文长度。训练目标与输入 shape 一致，忽略位采用 `IGNORE_INDEX=-100`，有效目标须落在词表内，且至少有一个监督位。

## 成功更新与墙钟

每次完成优化器更新后记录 $B,N$、`processedPositions`、`nonPadPositions`、`supervisedPositions`、`paddingPositions`、`examples` 和更新数。处理位置来自输入 shape，非 PAD 来自数据有效掩码，监督位置来自目标的 IGNORE 掩码。生成任务的有效输入范围由填充前长度提供。Corpus 窗口全部有效。两个位置集合的含义独立，EOS 可以作为有效输入位置的监督目标。失败尝试、评估和生成各自不增加成功更新计数或训练预算。

吞吐以相同训练计时范围内的 processed 或 supervised 位置除以 `trainDurationSec`，分母不可用时为 null。训练段和全调用范围的 `runWallSec`、历史字段及过渡导出见 [实验方法](../experiments.md)。训练计数支持不同实际 shape。恢复证据只核对 A 阶段的预算账本连续性，数据身份、调度与可复现训练协议由 B 阶段跟进。

[阶段索引、冻结 Oracle 与独立复跑入口](../scientific-rigor.md)
