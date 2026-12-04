# LoopLab Python 参考实现

Decoder-only MoE + Loop Transformer 的教学级 PyTorch 工程：训练、推理、评估与消融。CPU 可运行；检测到 CUDA / MPS 时自动使用（`--device auto`）。

```bash
uv sync --locked
uv run pytest                                     # 参考实现回归
LOOPLAB_TARGET=solutions uv run pytest exercises  # 参考答案通过练习测试
uv run looplab params --preset reference          # formula = actual = 8,396,034
```

| 模块 | 内容 |
|---|---|
| `functional.py` | 稳定 Softmax、交叉熵、单头因果注意力（教学版） |
| `norm.py` · `rope.py` | RMSNorm、RoPE（相邻成对旋转） |
| `attention.py` · `expert.py` · `block.py` | 多头因果自注意力、SwiGLU、Pre-Norm Block |
| `router.py` · `moe.py` | Top-K 路由与负载均衡、按 token 稀疏分发 |
| `recurrent.py` · `model.py` | Loop Core 与逐轮门控、LoopLM（四类消融架构） |
| `config.py` | 配置与参数计数公式、FLOPs 估算 |
| `tokenizer.py` · `data.py` · `tasks.py` | 字符级 Tokenizer、tiny 语料、合成推理任务 |
| `train.py` · `ablation.py` · `cli.py` | 训练循环与 checkpoint、2×2 消融与 JSON 导出、命令行 |
| `fixtures.py` | 生成跨语言数值样例（`uv run looplab fixtures`） |
| `mlp.py` · `bigram.py` | Day 1、Day 2 的教学模块 |

练习模板在 `exercises/`，参考答案在 `solutions/`，说明见 `exercises/README.md`。
`data/tiny_corpus.txt` 为本项目原创文本（CC BY 4.0），只用于离线 smoke test。

## PHASE 03-B V2 可复现实验

在仓库 checkout 的 `python/` 下执行。输出目录需为空，每个运行保存实际批次、预算、验证/测试轨迹和安全 checkpoint。

```bash
uv run looplab experiment-v2 --experiment-id phase-03b-cpu-smoke \
  --task parens --context 26 --steps 12 --warmup 2 --eval-every 3 \
  --batch-size 4 --seeds 3 --interrupt-after 6 --device cpu --threads 1 --out /tmp/looplab-03b
```

`looplab train --steps` 固定完整计划。`--stop-after` 写 checkpoint 并暂停于绝对步，`--resume` 沿用同一计划和数据身份。`looplab ablate` 输出 V1 历史过渡记录。将 V2 的 `experiment-v2.json` 导入 Workbench，文件显示为外部未验证。详见 [V2 数据与评估定义](../docs/decisions/0008-experiment-protocol-v2.md)。
