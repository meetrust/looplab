# 练习模板

每个文件对应一课，只保留函数签名、形状注释、数学提示与 `TODO`。按课程页“独立实现”一节的顺序完成。

| 课程 | 练习文件 | 运行测试 |
|---|---|---|
| 预备 | `day0_basics.py` | `uv run pytest exercises -k day0` |
| Day 1 | `day1_mlp.py` | `uv run pytest exercises -k day1` |
| Day 2 | `day2_bigram.py` | `uv run pytest exercises -k day2` |
| Day 3 | `day3_attention.py` | `uv run pytest exercises -k day3` |
| Day 4 | `day4_moe.py` | `uv run pytest exercises -k day4` |
| Day 5 | `day5_loop.py` | `uv run pytest exercises -k day5` |
| Day 6 | `day6_model.py` | `uv run pytest exercises -k day6` |
| Day 7 | `day7_ablation.py` + `day7_report.md` | `uv run pytest exercises -k day7` |

测试默认针对本目录（你的实现）运行。参考答案在 `../solutions/`，需要时显式打开；
`LOOPLAB_TARGET=solutions uv run pytest exercises` 用同一组测试检查参考答案（CI 运行这一条）。

Day 4 练习只传入有效位置。工程 Router 另用有效掩码计算辅助损失，专家分发仍按全部输入执行。Day 6 练习的 checkpoint 测试验证模型重建与 logits；完整计划、数据身份和 RNG 的恢复由 V2 CLI 协议和工程测试覆盖。
