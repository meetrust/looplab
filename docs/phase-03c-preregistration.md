# PHASE 03-C 预注册模板

**状态**：空白模板。经独立验收和明确授权后填写并锁定，随后开始 03-C。

| 预注册项 | 待填写 |
|---|---|
| 实验 ID、候选 commit、Git Tree、不可变 manifest SHA-256、负责人 | |
| 假设、可推翻假设的结果、主要及次要指标、多重比较策略 | |
| 各任务、上下文、难度、train/validation/test 的内容、批次及 tokenizer 指纹 | |
| 对照组、模型完整配置、实际 N、scale 来源及单独机制对照 | |
| 全部独立种子、配对规则、分层、运行顺序与再跑 ID | |
| `data` / `params` / `flops` 和每个种子的 D 参照 ID | |
| f 候选范围与步进、选中规则、匹配阈值及不可匹配处置 | |
| 完整 horizon、warmup、LR、batch、AdamW、设备、精度、线程和版本 | |
| 资源预算、停止条件、checkpoint 边界、失败及缺失值处置 | |
| validation 模型选择规则，最终 test 执行时点 | |
| 原始证据、运行 JSON、配置和公开报告路径 | |

冻结版本与定义见 [ADR 0008](decisions/0008-experiment-protocol-v2.md)。使用 `looplab experiment-v2` 发起同一数据与计划的四架构对照，按预注册选择唯一输出目录。参数与矩阵预算搜索依 `match_variants`，f 以 8 为步进，闭区间 [8, 16 × base.f]，最小绝对误差并列时取较小 f。当前交换阈值为绝对相对误差 1%。未达阈值保留 unmatched 和实测误差。重复训练暴露不增加独立种子数。

在报告中，使用每个独立 seed/run 的同任务、同难度实际分子和分母。配对差值用有效配对样本，缺组、失败、缺种子均可追溯。n=1 的 SD/SEM 为 null。只使用 validation 选择模型，最终 test 使用锁定规则。预注册规则一旦修改，应建立新的实验版本并保留旧记录。

单独的精确参考模型验证用 `--preset reference --match standalone` 和单 seed。预注册时确认 V=4096、N=512、B=1 及实际配置、线程和资源边界。独立的补充机制对照另行登记。
