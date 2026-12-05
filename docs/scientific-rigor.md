# Scientific Rigor

| 子阶段 | 交付范围 | 状态 |
|---|---|---|
| 03-A | 参数、执行深度、矩阵乘法估算、路由、训练计数及产品表述 | 已由主对话独立验收 |
| 03-B | 数据划分、评估、可复现训练及 V2 实验交换 | 主对话独立验收通过 |
| 03-C | 预注册的公平比较、参考规模和正式消融 | 主对话在接受受控原件审计和独立回执后关闭 |
| 03-D | V2 Workbench 呈现、结果可比性与全阶段工程验收 | 已授权实施，固定候选交验后由主对话独立复核 |

[科学数学契约](decisions/0007-science-contract-v2.md) · [实验方法](experiments.md) · [正式数据来源锁](evidence/scientific-rigor/phase-03d/sources.md) · [研发状态](status.md) · [路线图](roadmap.md)

03-A 的 Red 基准为 LoopLab `9f476d98c128ecd30c2f3785124404f7458c6989`，Git Tree 为 `67f6310dd6bb10fe80748f027fc0cfd06d7768f5`。原件 [独立 Oracle](../fixtures/science-contract-oracles.json) 的 SHA-256 为 `397f0cd481d4d1ce5ee000abe99b138fc9c3444a933051eb2875b0e593b70539`。其中 03-A 测试使用 O-01 至 O-07、O-09 与 O-13 的适用部分。旧 float64 fixture 与历史实验文件按原字节复验。历史预检中的验证损失批均值、任务 split、括号捷径和调度恢复观察仍可由 Oracle 原件复核。

[CPU 算子与历史核对的独立复跑入口](evidence/scientific-rigor/phase-03a/probe.py) 在仓库根执行 `PYTHONPATH=python/src python/.venv/bin/python docs/evidence/scientific-rigor/phase-03a/probe.py`。固定种子和 1 个 CPU 线程用于核验模块、实际算子及专家行数。完整命令、原始结果、提交指纹与 SHA256SUMS 随 03-A 独立验收包交付。

03-B 使用已验收的 `dfe5d648a3f94f8e87b4053f52d5b880269d4d58` 作为 Red。详见[冻结数据、评估、恢复及交换协议](decisions/0008-experiment-protocol-v2.md)、[来源记录](evidence/scientific-rigor/phase-03b/sources.md)和 [03-C 预注册模板](phase-03c-preregistration.md)。

可从 03-A 核验当前实现的计数和估算是否与数学契约相符。架构优劣、训练性能、教学效果及设备间比较需要独立的实验协议和数据。生产部署与自动化运维后置到 PHASE 08。
