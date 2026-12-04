<div align="center">

<sub><b>INTERACTIVE LLM ENGINEERING LAB</b></sub>

# LoopLab 交互式 LLM 工程实验室

**LoopLab · Interactive LLM Engineering Lab**

七天，从张量到 Loop-MoE：推导、实现并训练一个 Decoder-only MoE + Loop Transformer<br>
*Seven days from tensors to Loop-MoE: derive, implement and train a decoder-only MoE + Loop Transformer*

<a href="https://github.com/meetrust/looplab/actions/workflows/ci.yml"><img alt="CI 状态 · CI status" src="https://github.com/meetrust/looplab/actions/workflows/ci.yml/badge.svg"></a>

<a href="#课程路线--course-path">课程 Course</a> · <a href="#本地运行--run-locally">运行 Run</a> · <a href="#项目结构--structure">结构 Structure</a> · <a href="docs/experiments.md">实验 Experiments</a> · <a href="docs/sources.md">来源 Sources</a>

</div>

## 课程路线 · Course path

| 课程 Day | 主题 Topic | 学生交付 Deliverable |
|---|---|---|
| 预备 Prep | 线性代数、微积分与概率速查<br><sub>Linear algebra, calculus and probability</sub> | 通过预备诊断与 `day0_basics.py`<br><sub>Pass the diagnostic and `day0_basics.py`</sub> |
| Day 1 | 张量与神经网络<br><sub>Tensors and neural networks</sub> | 可训练 MLP，手算梯度与 Autograd 一致<br><sub>Trainable MLP, manual gradients match Autograd</sub> |
| Day 2 | 自回归语言建模<br><sub>Autoregressive language modeling</sub> | Bigram LM：数据、训练与生成<br><sub>Bigram LM: data, training, sampling</sub> |
| Day 3 | Transformer | Decoder-only Mini GPT，通过因果性测试<br><sub>Mini GPT that passes the causality test</sub> |
| Day 4 | MoE | 稀疏 MoE Block，专家调用与负载正确<br><sub>Sparse MoE block with correct dispatch and load</sub> |
| Day 5 | Loop Transformer | Loop Core，共享梯度与门控边界正确<br><sub>Loop core with correct shared gradients and gate bounds</sub> |
| Day 6 | Loop-MoE | 可训练的微型 Loop-MoE LM<br><sub>Trainable tiny Loop-MoE LM</sub> |
| Day 7 | 科研实验<br><sub>Research</sub> | 2×2 消融报告与闭卷重建<br><sub>2×2 ablation report and closed-book rebuild</sub> |

<sub>每课按“直觉 → 推导 → 形状 → 代码 → 实验 → 独立实现 → 验收”推进。Every lesson goes intuition → derivation → shapes → code → lab → implementation → tests.</sub>

## 概览 · Overview

LoopLab 是交互式教材、数学与模型可视化实验室和独立科研工作台。课程页的 PyTorch 代码直接取自 `python/` 中被测试的源文件；实验室的数字由 TypeScript 引擎在浏览器本地实时计算，与 PyTorch 生成的数值样例交叉核对。它受 GLM-5.4 相关公开研究启发，目标是架构原理级复现，不声称复刻任何私有代码、权重或性能。

LoopLab is an interactive textbook, a visual math and model laboratory, and a research workbench. The PyTorch code shown in lessons is read straight from the tested sources in `python/`; lab numbers are computed locally in the browser by a TypeScript engine and cross-checked against PyTorch-generated fixtures. It is inspired by public research around GLM-5.4 and reproduces architectural principles only; it does not claim to replicate any private code, weights or performance.

| **8** | **≈ 28 h** | **8** | **8,396,034** |
|---|---|---|---|
| 节课程（7 天 + 预备）<br><sub>lessons (7 days + prep)</sub> | 有效学习时间（设计目标）<br><sub>study time (design target)</sub> | 个实时计算实验<br><sub>live labs</sub> | 参考模型参数（PyTorch 计数）<br><sub>reference model parameters</sub> |

## 页面内容 · Contents

| 页面 Page | 路由 Route | 内容 What it holds |
|---|---|---|
| 学习总览<br><sub>Overview</sub> | `/` | 课程路径、进度、预备诊断、掌握度热力格、实验入口<br><sub>Path, progress, diagnostic, mastery heatmap, labs</sub> |
| 课程<br><sub>Lessons</sub> | `/learn/$lessonId` | 推导、代码、题卡、实验、关卡测验、练习与验收<br><sub>Derivations, code, question cards, labs, checkpoint quiz, exercises, tests</sub> |
| 复习<br><sub>Review</sub> | `/review` | 三格间隔复习：今天到期的题，每题换新变式<br><sub>Spaced review of due items with fresh variants</sub> |
| 实验室<br><sub>Labs</sub> | `/lab`、`/lab/$experimentId` | 八个实验：Tensor、Gradient、Softmax、Attention、MoE、Loop、Architecture、Ablation<br><sub>Eight labs</sub> |
| 模型工作台<br><sub>Workbench</sub> | `/workbench` | 结构、参数预算、正式研究与 V1/V2 导入<br><sub>Structure, budget, released research and V1/V2 import</sub> |
| 独立复现<br><sub>Assessment</sub> | `/assessment` | 闭卷练习、模块重建、期末测验、评分自评、答辩题<br><sub>Closed-book tasks, rebuild, final exam, rubric, defense</sub> |
| 参考资料<br><sub>References</sub> | `/references` | 来源核验状态与术语表<br><sub>Source status and glossary</sub> |

## 本地运行 · Run locally

Web（Node 22.12+、pnpm 10；`corepack enable` 后自动使用 `package.json` 锁定的 pnpm 版本）：

Web (Node 22.12+, pnpm 10; after `corepack enable` the pnpm version pinned in `package.json` is used):

```bash
corepack enable
pnpm install --frozen-lockfile
pnpm dev                 # http://localhost:3000
pnpm check               # oxlint + oxfmt + tsc + vitest + build
pnpm test:e2e            # Playwright（需要已安装的 Chromium）
```

若 `pnpm dev` 报 `vite: command not found` 或 `node_modules missing`，说明首次安装没有完成：再运行一次 `pnpm install` 即可，已下载的包不会重复下载。`pnpm run` 也会在依赖不完整时自动补装。

If `pnpm dev` reports `vite: command not found` or `node_modules missing`, the first install did not finish: run `pnpm install` again; packages already downloaded are reused. `pnpm run` also completes a partial install before running.

Python（uv，CPU 即可，检测到 CUDA / MPS 时自动使用）：

Python (uv; CPU is enough, CUDA / MPS are used when present):

```bash
cd python
uv sync --locked
uv run pytest                                    # 参考实现测试 · reference tests
uv run pytest exercises -k day3                  # 你的练习 · your exercises
uv run looplab train --preset tiny --task corpus --steps 300 --out runs/tiny
uv run looplab generate --checkpoint runs/tiny/model.pt --prompt "注意力"
uv run looplab experiment-v2 --experiment-id local-smoke --task parens --context 26 \
  --steps 12 --warmup 2 --eval-every 3 --batch-size 4 --seeds 3 --device cpu --threads 1 --out runs/local-smoke
```

在 `/workbench` 或 `/lab/ablation` 导入 `runs/local-smoke/experiment-v2.json`。

Import `runs/local-smoke/experiment-v2.json` in `/workbench` or `/lab/ablation`.

## 项目结构 · Structure

```text
apps/web/            TanStack Start 教学产品 · teaching web app
packages/core/       确定性数学引擎与数据契约 · math engine and data contract
python/src/looplab/  PyTorch 参考实现 · reference implementation
python/exercises/    练习模板与测试 · exercise templates and tests
python/solutions/    参考答案 · reference solutions
fixtures/            跨语言数值样例与 JSON Schema · cross-language fixtures
docs/                决策、教学设计、实验方法、来源 · decisions, design, methods, sources
.github/workflows/   CI
```

## 数据说明 · Data notes

参考模型有 8,396,034 个去重参数、6 次有效 Block 执行。FLOPs 为两种矩阵乘法估算，使用实际输入长度。Workbench 可查看 03-C 正式 V2 研究和 V1 历史 smoke。Vartrack 唯一预注册主要对照的正向假设未获支持。来源核验于 2026-12-04。

The reference model has 8,396,034 unique parameters and six block executions. Both matrix-multiply FLOP estimates use the actual input length. The Workbench presents released V2 research and V1 historical smoke runs. The sole preregistered primary Vartrack comparison did not support the positive hypothesis. Sources checked on 2026-12-04.

[实验方法 · Methods](docs/experiments.md) · [研究来源 · Research sources](docs/evidence/scientific-rigor/phase-03d/sources.md) · [研发路线图 · Roadmap](docs/roadmap.md)

## 许可证 · License

代码使用 MIT 许可证，课程文本使用 CC BY 4.0。

Code is MIT-licensed; course text is CC BY 4.0.
