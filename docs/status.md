# 当前实现状态（2026-11-29）

## 已完成并验证

| 范围 | 内容 | 验证 |
|---|---|---|
| 课程 | 预备模块 + Day 1–7，每课七个阶段、推导 / 实现任务（逐级提示 + 折叠答案）、题卡、形状表、常见误区、完成标准、练习文件、参考来源 | 21 个路由 SSR 返回 200；课程代码由 `python/` 源文件按区段导入，构建时校验 |
| 题库与题卡（2026-11-29，测验改版第 1 阶段） | 19 题：16 道单选（原 15 题补齐逐项干扰项解释 + 1 道负载均衡新题）、1 道可换数字的数值题、1 道形状题、1 道找错题；26 条误区目录；作答 → 选信心 → 核对 → 误区卡与回课链接；提示扣分（100 / 70 / 40 / 0）；只有第一次作答计分；对错 × 信心四象限与 1 / 3 / 7 天复习；键盘 1–9 / Enter / H / V；见 `decisions/0005` | Vitest：评分函数、题库结构、200 个种子与独立公式复核、复习间隔；e2e：信心必选、提示扣分、再答不计分、换数字、误区卡链接、键盘流程、v1 → v2 迁移；题卡判定后 axe 零违规 |
| 预备诊断 | 7 题，逐题切换，结果侧栏统计首次答对数与误区，按错题推荐复习课程 | e2e：提示、信心、判定、误区、刷新后保留 |
| 实验室 | Tensor、Gradient、Softmax、Attention、MoE、Loop、Architecture Builder、Ablation Workbench | e2e：参数修改确实改变计算；非法输入（k > E、内维不匹配、d 不整除头数、坏 JSON）给出错误 |
| 数学引擎 | `@looplab/core`：张量、Softmax / CE、注意力、RoPE、RMSNorm、SwiGLU、MoE 路由与分发、Loop 门控、参数与预算、数据契约、判分函数（数值 / 形状 / 顺序 / 数量级） | Vitest 88 项；其中 25 项与 PyTorch float64 fixtures 交叉核对，误差 < 1e−9 |
| 学习记录 | localStorage（v2），浏览进度、能力自评、每题作答与复习队列分开；版本迁移框架（v1 → v2 迁移前先备份）、损坏数据备份后重置、一键清除 | Vitest 迁移测试；e2e：刷新后保留、清除、损坏数据处理、浏览器内 v1 → v2 |
| 独立复现 | 闭卷练习、四个关键模块重建、评分规则自评（总分 100、结业线 85）、自检清单、答辩题 | 页面标注“自评 · 非教师验证成绩” |
| Python | LoopLM（四类消融架构）、稀疏 MoE、Loop Core、训练 / 评估 / checkpoint / 生成、合成任务、消融运行器、JSON 导出、CLI | pytest 34 项：因果性、稀疏 = 全专家参考、Top-1 renorm 无 router 梯度、共享梯度 = 展开拷贝之和、门控 β = 0 / 1、参数计数、round-trip、确定性恢复、Schema |
| 练习 | 8 份模板 + 参考答案 | 参考答案通过 22 项练习测试；模板未实现时测试失败（预期） |
| 真实实验 | 4 架构 × 2 种子 × 300 步，近似同参数量（最大误差 0.276%） | 结果见 `docs/experiments.md`，Workbench 内置 |
| 设计规范 | Tight Surface：token、bundle 组件、shadcn/ui 样式层（2026-11-29 确认不改用 Kumo，见 `decisions/0002`）、Night 默认 + Day 主题、Lucide、原生图表 | Playwright 202 项（1440 / 390）：axe 零违规（两套主题）、排版与文案、控件高度、可见标签、行长、贴边、无横向溢出、减弱动效、主操作数量；320px 全路由无溢出；README 检查 0 错误 |
| 工程 | pnpm workspace、Oxlint、Oxfmt、tsrs + tsc 7、Vitest、Playwright、Ruff、uv、GitHub Actions | `pnpm check` 通过；`pnpm typecheck:fast` 通过；生产构建与 `vite preview` SSR 正常 |
| 首页（2026-11-29 改版） | 首屏加 FIG.01 参数流（存储参数 / 每 token 执行两种口径，切换时宽度过渡、数字滚动）；四个同高指标卡（图标眉题 + 迷你图，入场从左生长）；课程与实验卡加 Lucide 图标；预备诊断改为逐题（StepFlow）+ 结果侧栏；章节标题改用 88px 描边编号；光晕移到首屏图形附近 | 页面高度 5,430 → 3,117 px（1440 宽）；FIG.01 两种口径之和分别等于 8,396,034 与 7,350,530（Vitest + Playwright）；单字孤行 0 处（全站 21 个路由 × 1440 / 390） |

## 未完成或有限制的部分

- **Tight Surface `tools/page_check.py` 没有在本环境执行**：它来自克隆的仓库，属于下载代码，本环境不运行。本项目在 `apps/web/tests/e2e/tight-surface.spec.ts` 中按同一份规则实现了大部分检查（blank band 与 section-gap 两项未实现）。建议在本地运行一次：`python3 tools/page_check.py http://localhost:4173/`（在 tight-surface 仓库内）。
- **视觉回归基线**只在沙箱的 Chromium 与字体下生成（`apps/web/tests/e2e/tight-surface.spec.ts-snapshots/`），默认不运行；在你的机器上需要 `VISUAL=1 pnpm test:e2e -- --update-snapshots` 重新生成。
- **macOS 本地运行（2026-11-29）**：用户机器（macOS arm64、Node 24.4.1）上 `pnpm install` 两次以 SIGABRT 中止（pnpm 10.0.0 与 10.34.9），中止时其余 226 个包已导入，只有 `@fontsource/noto-sans-sc`（压缩包 73.6 MB）一个文件都没写入，因此 `pnpm dev` 报 `vite: command not found`。已换成 4.6 MB 的可变字体包 `@fontsource-variable/noto-sans-sc`（见 `decisions/0001`），pnpm 锁定为 10.34.9 并开启 `verifyDepsBeforeRun: install`。没有拿到崩溃日志，中止的底层原因未确认；macOS 上的完整安装尚未由本环境实测。
- **Safari / iOS 未测**：只在 Chromium 下检查过；交互状态的触屏行为由 Playwright 移动端配置覆盖，真机轻点建议手动看一次。
- **训练规模**：只完成了 CPU smoke 规模的训练与消融；约 8.4M 的参考配置可以实例化、计数、前向反向，但没有做长时间预训练。吞吐量是共享 CPU 上的墙钟时间，波动大；显存与实测 FLOPs 未测。
- **GLM-5.4 官方博客**只取得标题，没有引用任何细节。
- **进阶选修**（MLA、DSA、双 Bank KV Cache、动态停止、分布式训练）按主提示词未纳入第一版。

- **测验改版第 2、3 阶段未做**：每课 8 题、阶段检查点、排序 / 排除 / 估算 / 分步题型、掌握度热图（第 2 阶段），以及复习队列页、自适应诊断、结业考试（第 3 阶段）都还没有实现。题库目前 19 题，复习时间已记录，但还没有集中复习的页面。

## 需要你决定的事项

1. **测验改版 Gate 1**：第 1 阶段已完成，确认后再开始第 2 阶段。
2. **许可证**：代码 MIT、课程文本 CC BY 4.0 是参照你其他仓库的默认选择，可改。
3. **部署**：代码已推送到 [meetrust/looplab](https://github.com/meetrust/looplab)，GitHub Actions 的 web 与 python 两个任务均通过；尚未部署到公网。TanStack Start 当前为 SSR 输出，若要用 GitHub Pages 需先改为静态预渲染，或选择支持 Node 服务的托管方式。
