# ADR 0008 · 数据、评估与实验交换 V2

**状态**：PHASE 03-B 已由主对话独立验收。适用于 V2 真实运行。

## 冻结标识

| 边界 | 版本 |
|---|---|
| 数学与算量 | `science-contract-v2`、`dense-matmul-v2`、`causal-triangular-v2` |
| 数据 | `task-data-v2`、`corpus-data-v2` |
| 评估 | `prompt-only-greedy-v2`、`corpus-nll-v2` |
| 检查点 | `looplab-checkpoint-v2` |
| 交换 | `schemaVersion: 2`、`looplab-experiment-v2` |

## 样本和数据身份

合成任务以 `[task, NFC(prompt)]` 的规范 JSON SHA-256 作为 prompt ID。协议将生成器版本、词表、任务、实际上下文、各分层容量/配额以及完整有序样本、标签和元数据写入 manifest。三个 split 实际求唯一 prompt ID 的交集。容量使用十进制字符串存储。配额按稳定分层分配，容量或上下文受限时记录缺额。批次从固定 train 成员中以显式 CPU Generator、`torch.randperm` 抽取。批内 prompt 唯一，跨步再见视为训练暴露。每批保留有序 ID 与指纹。比较组使用同种子的相同步序。

括号每个分配单元包含两条不同正例和两条负例。easy 负例左右数目不同，hard 负例数量相同且具有非法前缀。以独立栈求解验证，并在两个难度报告简单计数得分。变量追踪按 hop 分层，独立解析原始赋值、依赖顺序和干扰项。加法按位数分层，保留进位列和答案长度，用整数加法复验逐列计算。任务定义与上下文上界见 [生成器](../../python/src/looplab/task_protocol.py)。旧任务通过历史工具保留其数据语义。

Corpus 先按 Unicode 字符原文位置切分，再用训练段拟合词表。未见字符用独立 UNK ID。字面下划线和换行属于有效输入。长度为 L 的 split 共有 L−N 个合法窗口，末尾索引为 L−N−1。内置 corpus 使用 80/10/10 三段，直接构造时可以明确关闭 test。

## 训练与推理

NLL 为所有实际监督位置的交叉熵之和。验证 loss = NLL 总和 ÷ 监督位置，PPL = exp(loss)。空监督、空有效输入、非有限值与 PPL 溢出均有显式错误。合成任务监督答案加 EOS，语料监督窗口的下一个字符。验证用完整固定队列，每个成员计一次。周期 NLL 仅由专用验证 RNG 打乱批次顺序。训练曲线保留 LM loss、未加权 auxiliary balance、total objective、clip 前梯度范数、LR 和验证 loss。稠密组无辅助项，导出时对目标函数贡献为零。

有效输入以布尔 mask 标识，覆盖 prompt 和答案输入。每个 MoE 执行分别以有效位置的选中槽位及全专家平均概率计算辅助统计，再对所有执行求均值。路由和专家仍处理右侧 PAD，保留完整处理计数和分发行数。矩阵预算沿用 ADR 0007。路由诊断使用验证集的前 32 条或完整较小队列。门控按同一组有效位置计数。

生成评估独立以实际 prompt 的长度起步，greedy argmax，每例最多 8 个新 token。仅接受任务字符与 EOS。每例遇到 EOS 即停，完整答案及 EOS 都相符才成功。记录早 EOS、缺 EOS、多余内容、答案错误、非法 token、越界及非有限 logits。生成用完整前缀，禁止截断。上下文末位置可以预测 EOS。轨迹记录原始 token、ID/OOD 和难度。teacher-forced strict EM 是独立诊断，在确定性因果模型上允许与生成结果相等。两种评估都恢复模型模式及调用前 RNG。周期验证只取 validation，最终 test 仅在锁定计划终点运行。

## 检查点与计时

`--steps` 始终为完整计划的全局步目标及 cosine horizon。`--stop-after` 在指定的绝对更新边界保存，后续使用相同参数与数据恢复。V2 保存权重、优化器、步号、完整计划、数据/manifest/tokenizer 及 split 指纹、训练与验证 RNG、Python/NumPy/torch RNG、设备运行时身份、逐步记录和计时。先校验版本、边界、配置和状态，再恢复。文件原子替换，加载使用 CPU 和 `weights_only=True`。相同软件版本、同硬件与线程条件下复验 CPU 结果。CUDA/MPS 的确定性恢复待分别实测。旧 checkpoint 只有明确授权可信来源时才可显式读取历史安全类型，缺失累计前缀保留未知状态。

训练时间包含数据准备、传输、前后向、更新及训练指标，排除验证、生成、保存与日志。异步设备在测量边界同步。恢复段累加同范围的训练时间、处理与监督位置。V2 运行墙钟累计实际训练调用，独立恢复对照和最终 prompt 评估由证据边车记录。没有正的实测计时写 null。不同设备、精度或计时范围的吞吐没有直接可比性。

## 交换与来源

结构由 Core 的 Zod 定义，导出冻结 JSON Schema，Python 与 TS 分别执行语义验证并共用正负例。V2 同时保留实际运行状态、配置来源、计数、计划与实际匹配误差、训练曲线、生成分子和分母及路由门控统计。支撑轨迹、manifest、恢复对照和原始计时以文件保存。外部导入保留为未验证来源，即使文件声明 `synthetic=false`。精确 reference 需核对实际 ModelConfig 与 N=512，单组单 seed 命令使用 `--preset reference --match standalone`。四架构对照在出现混合 scale 时预先拒绝。V1 保留独立读取及历史文件。Workbench 按 [ADR 0009](0009-research-workbench.md) 导入及呈现 V2。

科学任务书、Oracle、Claude 原任务书与技术栈手册的哈希记录见 [03-B 来源](../evidence/scientific-rigor/phase-03b/sources.md)。原件与独立重放命令随交验包保存。03-C 可复制[预注册模板](../phase-03c-preregistration.md)，在获得授权后另立实验。
