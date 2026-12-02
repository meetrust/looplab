# LoopLab · PHASE 02-B 共享引擎与正式版本同步

LoopLab PR #2 的研发分支为 `codex/phase-02b-surface-integration`，沿用原接管 PR #1 的 `56f07cb3fe286bd7b87b841d79a8aa376588fc31` 及其父提交 `92768889114c9805abc8e307d240545bb4516104`。独立交验提交为 `3340e97d6a48de3e04c0771e839447d0e7c4b67f`，迁移前最终候选为 `9a83bb13cea850f66add944052906e240178508b`。第一轮 SG 的几何、日志和截图随仓库保留。 [研发 PR #2](https://github.com/meetrust/looplab/pull/2) · [原接管 PR #1](https://github.com/meetrust/looplab/pull/1) · [第一轮研发记录](ui-layout-fix.md) · [原始验收条文和资料指纹](evidence/ui-layout-hardening/acceptance-criteria.md)

## Tight Surface v2.8.0 发布来源

GitHub Release `465685551` 于 2026-12-02 02:24:36（马德里时间）正式发布。其附注标签对象 `8a3a3761189d40191168a2527ac0714da730cb07` 解析为提交 `498c6c44cbc69cda352ee11309e080d9dff8d898`。提交的完整文件树 `fef2d28caaf79f7e6ef5f3d57aa43d93293af52d` 与上游 PR #4 已批准候选 `b405ebc69130ff438d5b643fc3c2d92acff44d3d` 一致。消费基准是标签解析的完整提交。 [正式 Release](https://github.com/meetrust/tight-surface/releases/tag/v2.8.0) · [标签所指提交](https://github.com/meetrust/tight-surface/commit/498c6c44cbc69cda352ee11309e080d9dff8d898) · [发布 PR #4](https://github.com/meetrust/tight-surface/pull/4)

| 版本 | 固定值 |
| --- | --- |
| Tight Surface 正式标签 | `v2.8.0` |
| npm / 来源状态 | `2.8.0` / `released` |
| Engine / Rule Set / Fixture Set | `1.1.0` / `3` / `3` |
| Raw / Strict CLI Envelope Schema | `2` / `1` |

同步工具从该提交读取 Manifest 自身与其列出的全部五个文件，并验证包版本、每个文件的 SHA-256 和 Git Blob ID、187 个夹具 ID 及运行时 API。以下是正式版本在消费方的六文件指纹。 [来源定义](../tools/surface-source.mjs) · [来源锁](../tools/surface/lock.json) · [正式 Manifest](../tools/surface/manifest.json)

| 文件 | Git Blob ID | SHA-256 | 与已验收 P2 对照 |
| --- | --- | --- | --- |
| `CANDIDATE.md` | `fab9ea065bca1e5336454c926cb00596269e2a63` | `bb9144b16e945b76d11f31bab2b4eb80e21c7767c63af91ce6c54a9675ca3177` | 契约说明更新 |
| `README.md` | `8ac994f78e3ca4f14700a89ff69557e14c459e53` | `17f169029e6202699c5af562647a11d5dd05f748f8c61fe48bc42b94dff0c193` | 契约说明更新 |
| `engine.js` | `6bcd4b1d63e37c60dffd03507a090d96946356b4` | `e33549abc5567a251d1117d08e431ac22d37a2013178ec6ce873a4177b156d57` | 字节一致 |
| `fixtures.json` | `db2c43cc0d289747747029fa8846e50dcdca2aa5` | `1953c9714ebe7b3d9f4a31bf77c46b97ffe6f287d53b04c03299b7be4532170a` | 字节一致 |
| `golden.json` | `3541e3755b91d23775adf55ddf70387be9a806da` | `a74236ee98744732e7f46d58196d77ac73111a4cdd56966a9c79a694d3e81032` | 字节一致 |
| `manifest.json` | `cc9ed1799bfdaa513ce69d068bc7f52580bed9af` | `7a7a8897e3a4aff2c063bb907e1bec233a92e41648ad00adaea06187fcc83168` | 更新两份说明的哈希 |

历史 P2 Green 提交为 `46c13b42af98112a97bf7713cae24600879336fd`，npm 候选版本为 `2.8.0-candidate.0`。迁移前候选的 Manifest SHA-256 为 `015f8bea521bb234be4ab663a19520de845e7af9683485a4320d4a6d10fa6f4b`。原来源锁及 Manifest 逐文件保留其余旧指纹。 [历史 P2 提交](https://github.com/meetrust/tight-surface/commit/46c13b42af98112a97bf7713cae24600879336fd) · [历史消费锁](https://github.com/meetrust/looplab/blob/9a83bb13cea850f66add944052906e240178508b/tools/surface/lock.json) · [历史 Manifest](https://github.com/meetrust/looplab/blob/9a83bb13cea850f66add944052906e240178508b/tools/surface/manifest.json)

## 运行入口

共享契约及产品使用 `tools/surface-runtime.mjs` 加载经过哈希校验的相同字节，校验浏览器安装结果及每次实际 `scan` 的版本。产品根 `main` 自动发现可见 Portal。门禁独立判断每一域的 `scopeStatus`，用 DOM 选择器追踪 Required 实例和裁剪。旧检测器可从历史提交重放。

```sh
pnpm check:surface
pnpm test:surface-contract --browser chromium --out chromium.json --raw-out chromium-raw.json
pnpm test:surface-contract --browser webkit --out webkit.json --raw-out webkit-raw.json
node tools/surface-engine.mjs update --from /path/to/tight-surface --commit 498c6c44cbc69cda352ee11309e080d9dff8d898
```

常规检查离线只读。正式同步通过 11 项来源完整性检查，覆盖对照和变异负例。后续升级先审查并修改固定来源，再从对应 Git 对象运行显式更新，复验两个适配器和产品状态。 [正式契约](../tools/surface/README.md) · [上游迁移指南](../tools/surface/CANDIDATE.md) · [ADR 0006](decisions/0006-surface-spacing-ownership.md)

## 工程交付与设备门禁

迁移前候选 `9a83bb13cea850f66add944052906e240178508b` 的云端 Chromium、WebKit 各通过 621 项产品测试，按项目条件跳过 297 项。两个浏览器各通过 187 个共享夹具、80 条阈值及 10 条颜色检查。历史结果包含 SG-01/02/03 与 320px 键盘回归。 [迁移前候选 CI](https://github.com/meetrust/looplab/actions/runs/46779075141)

正式同步本地通过 tsrs、tsc、Vitest（Core 98 / Web 197）、生产构建及 README（0 错误、0 警告）。Ruff 检查及格式通过，Python 参考 34 项、练习解答 22 项、CLI smoke 均通过。生产构建仍报告既有的大于 500 kB 分块提示。正式同步以 PR #2 新候选的分支 push、GitHub 生成的 PR 合并结果及实际 `main` 提交的 CI 为交付证据。 [PR #2 检查](https://github.com/meetrust/looplab/pull/2/checks) · [main 的 CI](https://github.com/meetrust/looplab/actions/workflows/ci.yml?query=branch%3Amain)

Ubuntu WebKit 曾在单个固定定位共享夹具上得到 −43.6px，原 Golden 期望 −43.3px。已知差异限于该环境的这条精确几何比对。WebKit 云端门禁在 `xcode-27` 的 macOS 27 环境运行，继续精确比较原始 Golden。iOS Safari 真机与物理触屏仍待实测，属于 PHASE 02-C 公网发布前的必要门禁。 [Ubuntu WebKit 历史失败作业](https://github.com/meetrust/looplab/actions/runs/46778438850/job/143109952082) · [状态和验收清单](status.md)

## 产品语义与布局

- 参考资料的 `.stack.lg`、学习记录的 `.stack.lg`、答辩题组和外层栈记录真实间距所有权。Note、Figure、ErrorBox、答辩题等声明其实际内容类型。
- 评分条目、课程代码列、误区卡和工作台统计卡使用真实重复组。评分合计卡与评分条目组由外层 `sp-5` 隔开。排序题的内容卡及移动按钮组使用 `sp-2` 布局间距，按钮配对由共享引擎执行。
- 404 快速导航和 Portal 按钮组使用控件列表语义。404 链接对应实际导航控制，页面两张入口目录卡仍参与内容表面检查。
- 全站矩阵从实际应用进入 22 条路由与 404。每条路由有 Required 目标。每个默认和展开状态被独立记录，真实文档响应、主题、宽度、DPR 和根均出现在证据中。展开由折叠语义及稳定组件属性驱动，任何未完成的可见展开步骤使该记录阻断。
- 排除、未分类和异常原样记录在 Raw。每次扫描绑定可定位的候选 DOM 并记录样式、事实角色、配对、裁剪和豁免。门禁保留 N/A 的原始状态，失败、review、blocked 和 fallback 不计为通过。

## 复现产品矩阵

```sh
PLAYWRIGHT_JSON_OUTPUT_FILE=/tmp/looplab-chromium.json pnpm test:e2e --reporter=list,json
PW_BROWSER=webkit PLAYWRIGHT_JSON_OUTPUT_FILE=/tmp/looplab-webkit.json pnpm --filter @looplab/web test:e2e --reporter=list,json
python3 tools/surface-product-evidence.py --out /tmp/looplab-coverage /tmp/looplab-chromium.json /tmp/looplab-webkit.json --require-static chromium webkit
```

`PW_BASE_URL` 可指向预先启动的本机生产预览。`EVIDENCE=after` 启用可独立执行的 SG 原 108 点测量。`SURFACE_SCREENSHOTS=1` 包含失败的页面截图。独立交验包保存逐测试日志、覆盖矩阵、结构化诊断、历史前后几何、焦点和 Portal 图像。

## 浏览器回归中的章节深链接

在历史 PR #1 生产快照与本轮首次集成快照，WebKit 冷启动打开 `/learn/day4#s-lab` 后曾停在页首。目标节点已存在，故障属于应用初始化。LoopLab 在首次文档导航的渲染帧补做有效片段定位，并保留路由的滚动恢复。新增回归覆盖普通及编码片段、无效或未知片段，以及无片段课程在前进和返回时恢复滚动位置。Chromium 和 WebKit 的桌面及移动项目均复验该行为。

[消费方语义决定](evidence/ui-layout-hardening/contract-decisions.md)
