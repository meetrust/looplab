# PHASE 03-D 来源与复跑

| 固定对象 | SHA-256 或 Git 标识 |
|---|---|
| 科研任务书 | `e8effa294337ebe56c533ad55977831383a2fd8e29a5a6c47efa90603baa9732` |
| 独立 Oracle | `397f0cd481d4d1ce5ee000abe99b138fc9c3444a933051eb2875b0e593b70539` |
| 03-C Git commit | `79a999a8dc26210b22b4324fe888fa3c20726f0a` |
| 03-C Git Tree | `e94dd1bbc0d799f11de6d347157472285e1b60ae` |
| 03-C 最终 ZIP | `0a6df4b7912b5c082484d25bb53c6231585755f66af2ab264182818de569b29b` |
| 03-C 只读补充 ZIP | `5892b2f1b5f7fa6ed452177fb63c0f1f5d69470ca4162937e8431506d89931b1` |
| 正式 manifest | `9593a200f5953a04c571a9b2296e7b82b8ba8ac54318ede1115b776e563c87b5` |
| 最终资源账本 | `e116f23afc61a4e3c41691ee28a19e344acdeec0af427c99f1acdf51934bfefa` |

六份 `results/v2/` 聚合分片和 `results/baselines.json` 以原字节放入 Web 的静态来源目录。SHA-256、尺寸及 ZIP 内相对路径见 [索引](../../../../apps/web/src/content/data/phase-03c-index.json)。`analysis-inputs.json` 投影预注册登记配对和 Add 多字符层的原始聚合计数，另有产品哈希。数据选取及指纹核对只读原最终 ZIP 中的许可文件。Web 交付从产品索引按需读取相应分片。

```sh
python3 tools/research03d/sync_study.py /abs/looplab-phase-03c-final-evidence.zip --check
LOOPLAB_STUDY_COMPUTATION=/tmp/looplab-web-computation.json pnpm --filter @looplab/web exec vitest run src/lib/formal-study.test.ts
python3 tools/research03d/reconcile.py /abs/looplab-phase-03c-final-evidence.zip /tmp/looplab-web-computation.json
```

复算以冻结的 V2、`run-aggregates.json`、`analysis.json` 和 `baselines.json` 为输入，逐项检查计数、配对、分母与 Python 输出。正式 Test 原文及逐例轨迹的本机受控审计属于 03-C，独立回执的证据级别以主对话裁决为准。 [03-C CI](https://github.com/meetrust/looplab/actions/runs/47165202614) · [Draft PR #4](https://github.com/meetrust/looplab/pull/4)

## 教学一致性复核

| 内容 | 对照 |
|---|---|
| 预备模块与 Day 1 | 参数共享、形状、梯度累加及教学张量约定；学习目标与题库仍有效 |
| Day 2 与题库 | Softmax、teacher-forced 的训练语义与按监督位置加权的验证 NLL/PPL |
| Day 3 与题库 | 现实现是完整 QKᵀ/AV，因果屏蔽保持语义，理论三角估算独立 |
| Day 4 与题库 | 稳定 Top-K、去重参数、真实专家分发与仅有效位置辅助负载 |
| Day 5 与误区 | β=0 保持状态，候选 Core 仍执行；理论 KV Cache 与当前生成区分 |
| Day 6、答辩题、期末测验 | 8,396,034、6 次执行、真实 N、learned gate 项、检查点与完整训练计划 |
| Day 7 与实验报告 | V1/V2、严格生成分母、失配及缺失配对、分层、规则捷径和正式负结果 |
| Python 练习与参考解答 | 按模块复核对照入口，练习 TODO 与参考解答分开的结构继续使用 |

题库的期末题从既有分级题目抽取。评估分值、学习记录与课程结构沿用现有契约。 [教学设计](../../../teaching-design.md) · [科学契约索引](../../../scientific-rigor.md)
