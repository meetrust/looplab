# PHASE 02-B · 接管记录（未验收）

- LoopLab 基准：`92768889114c9805abc8e307d240545bb4516104`。
- 上游候选：Tight Surface PR #3，`ab5b4a80e4828572920c2c598c014f7a0bf517b3`；不是已发布版本。
- 仅在独立研发分支工作，不修改 main，不合并或发布。
- `tools/surface/` 是原样固定的候选契约；`lock.json` 记录来源、manifest 与 Git blob ID。
- `node tools/surface-engine.mjs check`：无网络完整性检查。
- `pnpm test:surface-contract`：使用 LoopLab 的 Playwright 依赖执行同一 JS、117 个共享页面、58 阈值和 10 颜色项；按手写期望及 golden 核对；支持 `--out FILE` 与 `--browser webkit|firefox|chromium`。
- 原 `surface-gap.ts` 和原定点/全站测试尚未替换；此提交只建立消费层并在既有 `pnpm test:e2e` 入口加契约前置门禁。
- 不能把候选源码或 PR 声称的运行结果当作已验证。提交时容器 GitHub DNS 不可解析，未运行完整构建和浏览器契约；等待 CI 的实际结果。
- 后续需核对 Claude 未推送工作、审查上游 D-01–D-14，完成 TypeScript 产品适配、动态状态、覆盖证明、同步更新命令、负例、全量回归。关注 Portal 在 main 外部、required 多匹配和嵌套/横向声明阈值。任何规则修改须有实际 Red/Green。
- 禁止修改基础 Token、原 SG-01/02/03 布局或启动 PHASE 03/04。当前不是最终验收。

