# LoopLab · PHASE 02-B 共享引擎迁移

本轮研发基准为 LoopLab PR #1 的 `56f07cb3fe286bd7b87b841d79a8aa376588fc31`，父提交为 `92768889114c9805abc8e307d240545bb4516104`。启动时本地 `main` 仍在 `33716243106497f5e9b1412ade9d4733803a055b`。从远端取回 PR 的 Git 对象后，本轮在 `codex/phase-02b-surface-integration` 上研发。第一轮 SG 的几何、日志和截图保存在 `docs/evidence/ui-layout-fix/`。本轮供独立验收。 [第一轮研发记录](ui-layout-fix.md) · [原始验收条文和资料指纹](evidence/ui-layout-hardening/acceptance-criteria.md)

## 固定来源与运行入口

| 版本 | 固定值 |
| --- | --- |
| Tight Surface P2 Green | `46c13b42af98112a97bf7713cae24600879336fd` |
| npm 候选 | `2.8.0-candidate.0` |
| Engine / Rule Set / Fixture Set | `1.1.0` / `3` / `3` |
| Raw / Strict CLI Envelope Schema | `2` / `1` |
| Engine SHA-256 | `e33549abc5567a251d1117d08e431ac22d37a2013178ec6ce873a4177b156d57` |
| Manifest SHA-256 | `015f8bea521bb234be4ab663a19520de845e7af9683485a4320d4a6d10fa6f4b` |

`tools/surface/` 保存六个原样 Git Blob 与消费锁。同步先校验上游提交及 npm 候选版本，再核对完整 Manifest、SHA-256、Blob ID 和离线运行时 API 版本。共享契约及产品使用 `tools/surface-runtime.mjs` 加载经过哈希校验的相同字节，校验浏览器安装结果及每次实际 `scan` 的版本。产品根 `main` 自动发现可见 Portal。门禁独立判断每一域的 `scopeStatus`，用 DOM 选择器追踪 Required 实例和裁剪。旧检测器可从历史提交重放。

```sh
pnpm check:surface
pnpm test:surface-contract --browser chromium --out chromium.json --raw-out chromium-raw.json
pnpm test:surface-contract --browser webkit --out webkit.json --raw-out webkit-raw.json
node tools/surface-engine.mjs update --from /path/to/tight-surface --commit 46c13b42af98112a97bf7713cae24600879336fd
```

普通检查是离线只读操作。未来候选或正式版本升级须先审查并修改固定来源，再从对应 Git 对象运行显式更新，复验两个适配器和产品状态。正式版只有在发布来源、API 及契约矩阵完成核对后才可替换候选。 [来源锁](../tools/surface/lock.json) · [上游候选契约](../tools/surface/CANDIDATE.md) · [ADR 0006](decisions/0006-surface-spacing-ownership.md)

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
