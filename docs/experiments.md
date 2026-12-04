# 实验方法与已完成的运行

## PHASE 03-C 正式研究

模型工作台可按需读取六个冻结 V2 分片。唯一主要对照为 Vartrack FLOPs-matched 的 D_loop_moe − A_dense，先对正式 Test OOD hops 5、6、8 的严格生成 EM 等权汇总，每 hop 128 个样本，再按 seed 配对。有效 n 为 5/5，均值 −1.354166667、样本 SD 7.521489757、SEM 3.363712478，单位为百分点。预注册正向假设未获支持。次要与机制有效配对分别为 57/58 与 6/6。

90 个逻辑 Run 中有 89 个第 300 步有效终点。第 81 条资源上限终止，保留第 150 步 checkpoint，从最终 EM 和完整配对排除。六份分片共 93 个成员，其中 3 条 D 参照跨分片复用。正式 Test 的 Vartrack 首个数字赋值基线为 743/896，被引用数字根为 896/896，Parens 左右括号数基线为 768/1024。数字根规则揭示当前 Vartrack 分布的捷径，等量错误嵌套是 Parens 计数规则的困难负例。结论范围以预注册合成任务和具体训练设置为准。

内部验收基于受控原件审计和独立回执。主对话对私有 Test 原文及逐例生成轨迹的访问范围有限。 [来源与复算入口](evidence/scientific-rigor/phase-03d/sources.md) · [研究协议](phase-03c-training-protocol.md)

## 本地 V2 smoke 与独立导入

`looplab experiment-v2` 写出四架构 V2 数据、manifest、生成轨迹与训练证据。见[协议与指标定义](decisions/0008-experiment-protocol-v2.md)及[预注册模板](phase-03c-preregistration.md)。`looplab ablate` 是 V1 历史过渡入口。

## 2×2 消融设计及当前预算

| 组 | FFN | 结构 | 门控 |
|---|---|---|---|
| A · Dense | 稠密 SwiGLU | 4 层堆叠，T = 1 | 无（β ≡ 1） |
| B · MoE | Top-2 MoE（E = 4） | 4 层堆叠，T = 1 | 无（β ≡ 1） |
| C · Loop Dense | 稠密 SwiGLU | Prelude 1 · Core 2 × T 2 · Coda 1 | 逐轮可训练 |
| D · Loop-MoE | Top-2 MoE（E = 4） | Prelude 1 · Core 2 × T 2 · Coda 1 | 逐轮可训练 |

- 三种预算来自 `looplab experiment-v2 --match data|params|flops`。数据匹配沿用默认配置。按参数或 FLOPs 匹配时，以 D 为参照，只调整其余各组的中间维度 f（步长 8）。当前 FLOPs 匹配基于 `dense-matmul-v2` 和本合成数据入口的实际固定张量长度，报告相对误差 $(x-x_{ref})/x_{ref}$。同参数、同 FLOPs、同数据不能同时严格相等。
- 门控是额外变量：A、B 没有门控而 C、D 有。若要单独研究门控，再加一组固定 β = 1 的循环模型（`ModelConfig(gate="fixed", fixed_beta=1.0)`）。
- 合成任务（[`task_protocol.py`](../python/src/looplab/task_protocol.py)）：parens（括号平衡，Y / N）、vartrack（变量链追踪，含干扰赋值）、add（加法）。每个任务有训练难度集合与评估难度集合，评估集合包含训练中没出现的难度。
- V1 只记录 teacher-forced exact match。V2 主指标是实际 prompt-only greedy strict EM，teacher-forced strict EM 用于独立诊断。Validation NLL 按全部监督位置加权，PPL 为加权 NLL 的指数。生成 EM 的分母是该 split、难度下的已评估样本总数，缺 EOS 等错误仍计入分母。
- 当前的计算契约见 [ADR 0007](decisions/0007-science-contract-v2.md)。实际训练计数按成功更新聚合。完整矩阵与理想因果三角的矩阵乘法估算各自按实际处理位置累计。评估和生成单独于训练，数据划分、评估与调度协议见 ADR 0008。

## PHASE 03-A 训练预算账本

`looplab train` 在 `metrics.json` 输出 `trainingBudget`，保留原顶层字段并附 `legacyFieldMeaning`。`looplab ablate --out <name>.json` 同目录写入 `<name>.budget-ledger.json`，以运行 ID 关联 Workbench V1 过渡文件。V1 保留 `budget.trainTokens` 与 `runtime.tokensPerSec` 作为监督口径。新过渡导出的 `trainFlopsEstimate` 按完整矩阵逐步相加，识别依据为明确的 `dense-matmul-v2` 公式标签。已有 V1 文件保留其历史口径。

| 账本字段 | 数据来源与范围 |
|---|---|
| `ledgerVersion`、`scienceContract`、`denseEstimator`、`idealCausalEstimator` | 账本结构、数学语义与两种估算方法的独立版本 |
| `steps` | 本段每个成功更新的 step、B、N、位置计数、样本计数、更新计数及两种训练矩阵估算 |
| `segment`、`cumulative` | 本次调用及已知完整历史的计数、训练时间、两种吞吐。旧 checkpoint 缺少全段计数时累计总量为 null，`priorUnknownCompletedUpdates` 记录缺失更新数，`knownSuffix` 汇总迁移后的已知部分。 |
| `trainDurationSec` | 聚合本段数据抽取、传输、前向、反向、更新与训练指标采集的连续训练区间；周期验证、记录打印、最终验证和保存另计。异步设备在区间边界同步。 |
| `runWallSec` | 从进入 `train()` 到最终验证及选用的 checkpoint 写入完成。外层模型报告、导出与门控/路由分析使用各自的范围。 |
| `processedPositionsPerSec`、`supervisedPositionsPerSec` | 对应计数除以同一统计范围的训练时间。无正的实测时间或无成功更新时为 null，并记录原因。 |

V2 的语义验证核对实际形状、计数恒等式、估算器、成功步号、缺项与可比性。V1 继续按其原有结构读取。

## 已完成的真实运行（仓库内置，V1 legacy）

源文件 `python/runs/ablation-vartrack-params.json` 与 Workbench 的 `apps/web/src/content/data/` 副本逐字节一致。Git Blob 为 `e34749396d8cba830772c9db88dce2e027a50c16`，SHA-256 为 `6ab9ecf5fa59b7077aaa315b68cf02fe7e0a80e7feb787bf234f14a6df1f6aa9`。下列原始命令保存运行来源，请使用独立输出路径复跑。

```bash
cd python
uv run looplab ablate --task vartrack --match params --seeds 0 1 --steps 300 --batch-size 32 --context 48 \
    --out runs/ablation-vartrack-params.json
```

- 设备：沙箱 CPU（2 线程），PyTorch 2.15.0；生成时间 2026-11-29T01:45:04Z。
- 规模：d = 64、4 头、E = 4、k = 2、上下文 48、300 步 × batch 32，每 run 记录 19,200 个监督位置，训练按固定张量形状处理 460,800 个位置。**这是 smoke 规模**，用于检查管线、练习读图与写结论，不是性能跑分。

| 组 | f | 总参数 | 匹配误差 | legacy 训练 FLOPs（记录值） | 验证损失（2 种子） | 跳数 8（分布外）teacher-forced EM | 平均时长 |
|---|---|---|---|---|---|---|---|
| A · Dense | 512 | 463,424 | −0.276% | 5.48e10 | 0.198 ± 0.045 | 52.3% | 23.1 s |
| B · MoE | 128 | 464,448 | −0.056% | 3.22e10 | 0.172 ± 0.030 | 71.5% | 21.0 s |
| C · Loop Dense | 512 | 463,682 | −0.220% | 8.19e10 | 0.214 ± 0.010 | 45.7% | 34.8 s |
| D · Loop-MoE | 128 | 464,706 | 参照 | 4.81e10 | 0.216 ± 0.015 | 46.1% | 33.0 s |

读法：这个 tiny、短训练的历史 smoke 记录每组两个种子，展示验证损失与分布外 teacher-forced EM 的观察值。解释同种子差异需要逐 Run 数据，生成表现需使用有真实生成评估的实验。

### 历史预算重估

每个种子、每组共处理 $300\times32\times48=460{,}800$ 个位置，监督位置为 19,200，倍率为 24。八条旧记录的 FLOPs 等于旧三角估算乘监督位置。旧 Python 数值函数实际包括每轮 learned gate 投影，随文件导出的公式文字漏写该项。历史 `trainTokens` 与 `tokensPerSec` 同为监督口径，旧计时包含周期验证，最终验证在该计时之外。旧记录缺少有效输入掩码，非 PAD 数留空。

| 组 | 历史记录每 run | 三角重估（每 run） | 当前完整矩阵重估（每 run） |
|---|---:|---:|---:|
| A · Dense | 54,765,158,400 | 1,314,363,801,600 | 1,347,629,875,200 |
| B · MoE | 32,233,881,600 | 773,613,158,400 | 806,879,232,000 |
| C · Loop Dense | 81,926,553,600 | 1,966,237,286,400 | 2,016,136,396,800 |
| D · Loop-MoE | 48,129,638,400 | 1,155,111,321,600 | 1,205,010,432,000 |

两列重估依据固定配置、旧记录的张量形状和 [独立 Oracle O-04](../fixtures/science-contract-oracles.json)。历史损失、准确率与墙钟仍以源记录为准。
