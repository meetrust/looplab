# 0001 · 总体架构与技术栈落地

- 状态：采纳（2026-11-29）
- 依据：`AI_Agent_Engineering_Tech_Stack.pdf`（Technology Playbook v1.0）与 LoopLab 工程研发主提示词

## 决定

| 层 | 选型 | 版本（npm / PyPI 实查） | 说明 |
|---|---|---|---|
| Web 产品层 | React + TypeScript + Vite + TanStack Start / Router | React 19.3.1 · TS 7.0.2 · Vite 8.4.0 · Start 1.170.0 · Router 1.170.46 | 独立 Web 产品，按手册优先 TanStack Start；SSR 输出，深链接可直接访问 |
| 样式与组件 | Tailwind CSS v4 + shadcn/ui（Base UI） | Tailwind 4.3.5 · @base-ui/react 1.9.0 | 见 0002 |
| 动效 | Motion | 14.14.0 | 只用于 MoE 分发芯片的位置变化；`MotionConfig reducedMotion="user"` |
| 数学渲染 | KaTeX | 0.19.1 | 服务端渲染，同时输出 MathML 供读屏 |
| 工具链 | pnpm · Oxlint · Oxfmt · tsrs + 官方 tsc | Oxlint 1.95.0 · Oxfmt 0.80.0 · tsrs 7.1.0-beta.tsrs5 | `typecheck:fast` 用 tsrs，`typecheck` 用 tsc 7 做兼容验证 |
| 测试 | Vitest · Playwright · axe-core | Vitest 5.1.2 · Playwright 1.65.1 | 数学、状态、组件与端到端 / 无障碍 / 视觉 |
| Python 智能层 | Python + PyTorch · uv · Ruff · pytest | PyTorch 2.15.0 · uv 0.11 · Ruff 0.16 | 真实训练、推理、评估与消融 |

## 不引入的东西

- **没有服务端函数、数据库、登录**：课程内容是版本控制内的 TypeScript 文件，学习记录存 localStorage（带版本迁移与重置）。TanStack Query 没有真实异步数据需求，暂不引入。
- **没有 Python Web 服务**：浏览器不执行任何 Python 代码；真实训练由学习者在本地运行 `looplab` 命令，结果以 JSON 导入 Web。将来确需远端训练时按手册采用 FastAPI + Pydantic + OpenAPI / JSON Schema。
- **没有 Hono、Better Auth、Drizzle、PostgreSQL、Cloudflare、Rust**：本期没有多用户、持久化或性能瓶颈需求。

## 系统边界

```text
packages/core  (TypeScript，确定性小规模计算，float64)
      │  同一组定义、同一组 fixtures
python/        (PyTorch，真实模型、训练、消融，导出 JSON)
      │  fixtures/*.json（数值样例）· fixtures/schema/experiment-bundle.schema.json（Zod 导出）
apps/web       (TanStack Start：课程、实验室、工作台、评估)
```

## 环境核验中的偏差与处理

- 沙箱无法访问 download.pytorch.org，PyTorch 从 PyPI 安装（Linux 轮子带 CUDA 依赖，体积大，但可在 CPU 上运行）。
- 沙箱无法访问 Google Fonts，字体改用 @fontsource 自托管：Chakra Petch 500/600/700、Noto Sans SC 400/500/700/900、JetBrains Mono 400/600/700，与 Tight Surface 规定的字重一致，也满足“图表不依赖第三方 CDN”。
- 2026-11-29：Noto Sans SC 从静态包 `@fontsource/noto-sans-sc`（压缩包 73.6 MB、1,905 个文件，是其他依赖压缩包的 20 倍以上）换成可变字体包 `@fontsource-variable/noto-sans-sc`（4.6 MB、112 个文件，一个 wght 100–900 文件覆盖 400/500/700/900）。原因：在用户的 macOS（arm64、Node 24.4.1）上，pnpm 10.0.0 与 10.34.9 两次安装都以 SIGABRT 中止，中止时其余 226 个包已导入，只有这个包一个文件都没有写入。可变字体包的族名是 “Noto Sans SC Variable”，在 `app.css` 中把它补到 token 字体栈最前面，其余字体栈与 Tight Surface 一致。中止的底层原因（Node、pnpm 或系统）没有拿到崩溃日志，尚未确认。
- Playwright 1.65 需要的 Chromium 构建无法下载；沙箱内用 `PW_CHROMIUM_PATH` 指向已安装的 Chromium 运行。CI 中正常执行 `playwright install`。
