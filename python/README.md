# LoopLab Python 参考实现

Decoder-only MoE + Loop Transformer 的教学级 PyTorch 工程：训练、推理、评估与消融。CPU 可运行；检测到 CUDA / MPS 时自动使用（`--device auto`）。

```bash
uv sync
uv run pytest                                     # 34 个参考实现测试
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
