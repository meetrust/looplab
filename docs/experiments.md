# 实验方法与已完成的运行

## 2×2 消融设计

| 组 | FFN | 结构 | 门控 |
|---|---|---|---|
| A · Dense | 稠密 SwiGLU | 4 层堆叠，T = 1 | 无（β ≡ 1） |
| B · MoE | Top-2 MoE（E = 4） | 4 层堆叠，T = 1 | 无（β ≡ 1） |
| C · Loop Dense | 稠密 SwiGLU | Prelude 1 · Core 2 × T 2 · Coda 1 | 逐轮可训练 |
| D · Loop-MoE | Top-2 MoE（E = 4） | Prelude 1 · Core 2 × T 2 · Coda 1 | 逐轮可训练 |

- 三种预算匹配（`looplab ablate --match data|params|flops`）：以 D 为参照，只调整其余各组的中间维度 f（步长 8），报告相对误差 $(x-x_{ref})/x_{ref}$。同参数、同 FLOPs、同数据不能同时严格相等。
- 门控是额外变量：A、B 没有门控而 C、D 有。若要单独研究门控，再加一组固定 β = 1 的循环模型（`ModelConfig(gate="fixed", fixed_beta=1.0)`）。
- 合成任务（`python/src/looplab/tasks.py`）：parens（括号平衡，Y / N）、vartrack（变量链追踪，含干扰赋值）、add（加法）。每个任务有训练难度集合与评估难度集合，评估集合包含训练中没出现的难度。
- 评估：teacher-forced exact match——答案与结束符每个位置的 argmax 都正确才算对；单字符答案下等价于贪心解码。
- 记录：命令、配置、种子、训练 token 数、参数量（PyTorch 实际计数）、执行参数量、训练 FLOPs 估算及口径、设备、墙钟时间与吞吐、训练 / 验证损失曲线、梯度范数、最终验证损失与困惑度、每次 MoE 执行的专家负载、每轮门控 β 均值与直方图。测不到的指标写 null，界面显示“未测”。

## 已完成的真实运行（仓库内置）

文件：`python/runs/ablation-vartrack-params.json`（同一份复制到 `apps/web/src/content/data/` 供 Workbench 载入）。

```bash
cd python
uv run looplab ablate --task vartrack --match params --seeds 0 1 --steps 300 --batch-size 32 --context 48 \
    --out runs/ablation-vartrack-params.json
```

- 设备：沙箱 CPU（2 线程），PyTorch 2.15.0；生成时间 2026-11-29T01:45:04Z。
- 规模：d = 64、4 头、E = 4、k = 2、上下文 48、300 步 × batch 32，每组训练 19,200 个答案 token。**这是 smoke 规模**，用于检查管线、练习读图与写结论，不是性能跑分。

| 组 | f | 总参数 | 匹配误差 | 训练 FLOPs（估算） | 验证损失（2 种子） | 跳数 8（分布外）准确率 | 平均时长 |
|---|---|---|---|---|---|---|---|
| A · Dense | 512 | 463,424 | −0.276% | 5.48e10 | 0.198 ± 0.045 | 52.3% | 23.1 s |
| B · MoE | 128 | 464,448 | −0.056% | 3.22e10 | 0.172 ± 0.030 | 71.5% | 21.0 s |
| C · Loop Dense | 512 | 463,682 | −0.220% | 8.19e10 | 0.214 ± 0.010 | 45.7% | 34.8 s |
| D · Loop-MoE | 128 | 464,706 | 参照 | 4.81e10 | 0.216 ± 0.015 | 46.1% | 33.0 s |

读法：在这个 tiny、短训练、只有 2 个种子的设置下，四组的验证损失差异与种子间波动同量级，不能据此判断架构优劣；循环组没有表现出长度外推优势。这是一个负结果，说明需要更长的训练、更多种子或更合适的任务才能回答问题。D 不必胜出。
