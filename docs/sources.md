# 来源清单（核验日期 2026-11-29）

核验方式：抓取页面，读取标题、作者、日期与摘要；Switch Transformers 另读取了正文第 2.2 节的辅助损失定义。界面上的同一份清单在 `apps/web/src/content/references.ts`，包含“原文支持的结论”与“本项目选择”。

| 来源 | 状态 | 本项目用途 |
|---|---|---|
| [Attention Is All You Need](https://arxiv.org/abs/1706.03762)（Vaswani 等，2017） | 已核验 | 缩放点积注意力、多头、因果掩码 |
| [Universal Transformers](https://arxiv.org/abs/1807.03819)（Dehghani 等，2018） | 已核验 | 沿深度复用同一个 Block 的循环思想；动态停止仅作对照 |
| [Switch Transformers](https://arxiv.org/abs/2101.03961)（Fedus、Zoph、Shazeer，2021） | 已核验（含第 2.2 节） | Top-1 路由、输出乘以路由概率、辅助损失 α·N·Σ f_i P_i（α = 10⁻²） |
| [Scaling up Test-Time Compute with Latent Reasoning: A Recurrent Depth Approach](https://arxiv.org/abs/2502.05171)（Geiping 等，2025） | 部分核验（摘要） | 在隐空间迭代循环块扩展测试时计算；Prelude / Core / Coda 命名为本项目选择 |
| [GLM-5.4 官方技术博客](https://z.ai/blog/glm-5.4) | 仅取得标题 | 标题为 “Toward Generalized Coding with Our First Loop Transformer”；正文由脚本渲染未能读取，未引用任何架构细节、参数或跑分 |
| [RoFormer](https://arxiv.org/abs/2104.09864)（Su 等，2021） | 已核验 | RoPE |
| [Root Mean Square Layer Normalization](https://arxiv.org/abs/1910.07467)（Zhang、Sennrich，2019） | 已核验 | RMSNorm（不减均值） |
| [GLU Variants Improve Transformer](https://arxiv.org/abs/2002.05202)（Shazeer，2020） | 部分核验（摘要） | SwiGLU 前馈结构 |
| [PyTorch · The Fundamentals of Autograd](https://docs.pytorch.org/tutorials/beginner/introyt/autogradyt_tutorial.html) | 已核验 | 计算图与梯度累加 |
| [Let's build GPT: from scratch, in code, spelled out.](https://www.youtube.com/watch?v=kCc8FmEb1nY)（Andrej Karpathy） | 已核验（标题与频道） | 从最小可运行模型逐步加组件的教学顺序 |

不引用无法核验的厂商架构、参数或跑分；不据 GLM-5.4 推测其他闭源模型的内部设计。课程文本为本项目自主撰写。
