# UI 布局专项：相邻独立表面间距（SG-01 / SG-02 / SG-03）研发记录

> 执行依据：《LoopLab｜全站 UI 布局缺陷审查与 Tight Surface 质量治理报告》（下称“报告”）。本文按报告第 10 节整理，供独立复核。
> 记录日期：2026-11-30。所有数值都来自下面列出的实际运行；没有运行的项目在第 9 节单列，不算作通过。

## 1. 结论

- 报告的三处缺陷在浏览器里实测确认：三处都是 **G = 0**（边框相接），没有几何重叠，和报告的静态推断一致。Night / Day 两套主题、6 种宽度、两种等效缩放、各个状态下共 108 次测量，修复前全部是 0。
- 修复方式是让**共同的布局容器拥有间距**：三处都改成由 `.stack.lg`（`sp-5` = 24px）统一提供间距。只改了 JSX 结构，忽略空白后共 8 行新增、1 行删除；没有改 CSS、Token、Note 文案或业务逻辑。修复后同样 108 次测量全部是 **G = 24px**。
- 新增 `surface-gap` 几何检测：全站 22 个路由与 404 页、6 种宽度、两套主题，默认状态和全部展开各扫一遍；另外在实验告警、关卡结果、复习、诊断、逐课全部判定后等 70 个动态状态下各扫一遍。**全站没有发现其他同类缺陷**（第 6 节）。
- Tight Surface 现有的 `page_check.py`（v2.6.4）在修复前的三个缺陷页面上是 0 FAIL、0 WARN，现有检查覆盖不到这类缺陷。经确认，同一检查已随 Tight Surface v2.7.0 发布（[PR #2](https://github.com/meetrust/tight-surface/pull/2) 已合并，标签 `v2.7.0` → `36bda3a`），见第 7 节。

## 2. 版本

| 项目 | 值 |
| --- | --- |
| 修复前（报告基准） | [`33716243106497f5e9b1412ade9d4733803a055b`](https://github.com/meetrust/looplab/commit/33716243106497f5e9b1412ade9d4733803a055b) |
| 修复与测试 | [`d54d52f7295ce6044bf1057516f6c4e8055660fa`](https://github.com/meetrust/looplab/commit/d54d52f7295ce6044bf1057516f6c4e8055660fa)，分支 `main` |
| 本记录与证据 | 本文件所在的下一个提交 |
| 差异 | [3371624…d54d52f](https://github.com/meetrust/looplab/compare/33716243106497f5e9b1412ade9d4733803a055b...d54d52f7295ce6044bf1057516f6c4e8055660fa) |
| Tight Surface | v2.6.4（[`1e3c987`](https://github.com/meetrust/tight-surface/commit/1e3c987142d9c77fa54c5a8964fcdbca9c0ffe33)），只用其 `tools/page_check.py` 做整页检查；本次未改动 |
| 浏览器 | Chromium 153.0.8010.12（Playwright 1.65.1） |

## 3. 代码变更

### 3.1 三处缺陷

| 编号 | 文件 | 变更 | 结构 |
| --- | --- | --- | --- |
| SG-01 | `apps/web/src/routes/references.tsx` | `.stack.lg` 的闭合标签移到 `</Note>` 之后 | `div.stack.lg` > 资料卡 × 7、`div.note.warn` |
| SG-02 | `apps/web/src/routes/assessment.tsx` | 外层新增 `.stack.lg`，里面是原来的题组 `.stack` 和提醒 | `div.stack.lg` > `div.stack`（答辩题 × 5，12px）、`div.note` |
| SG-03 | `apps/web/src/components/pages/home.tsx` | 新增 `.stack.lg` 包住 `MasteryHeat` 与管理卡片 | `div.stack.lg` > `figure.fig`、`div.card` |

`git diff -w 3371624 d54d52f -- apps/web/src`：3 个文件，8 行新增，1 行删除；增加的是两个 `<div className="stack lg">` 开闭标签和三行说明注释。`home.tsx` 和 `assessment.tsx` 在普通 diff 里看起来改动很多，只是 oxfmt 重新缩进。

报告第 4.4 节的约束逐条对照：

- 没有给全局 `.note` / `.card` / `.fig` 加外边距，没有改 `--sp-*`，没有用空 `div`、`<br>`、透明边框、`translateY`、`z-index` 或阴影。
- `SectionHead` 到第一块表面的距离保持 `sp-6` = 32px，三处都有断言，没有出现双重间距。
- Note 的文案、图标、颜色、圆角、描边和 `max-width: 75ch` 都不变。SG-01 修复后提醒宽 582.75px（75ch），左边与资料卡对齐（都是 164px），用例里有断言。
- SG-03 的清除记录对话框仍能打开、取消；损坏恢复时卡片内的提醒照常出现。业务代码没有改动。

### 3.2 检测与测试（全部在 `apps/web/tests/e2e/`）

| 文件 | 内容 |
| --- | --- |
| `surface-gap.ts` | 检测器（规则见第 4 节）、`expectSurfaceGaps`、`expandAll`（打开全部 `<details>`、课内练习的逐级提示与答案、题卡提示） |
| `surface-gap.spec.ts` | Token 与焦点环守卫；SG-01 / 02 / 03 定点断言；全站扫描 |
| `surface-gap-detector.spec.ts` | 检测器 17 个正反例（报告 §8.2 的 fixture 清单，另加分段标签栏一例） |
| `surface-gap.evidence.spec.ts` | 本记录用的测量与截图，`@evidence` 标签，默认不运行 |
| `labs`、`checkpoint`、`phase3`、`progress`、`lessons-sweep`、`quiz` 六个原有 spec | 在已经走到的动态状态处加一次 `expectSurfaceGaps` |
| `playwright.config.ts` | `@evidence` 与 `@visual` 一样，只在设了对应环境变量时运行 |

定点断言与报告第 7 节的建议一致，另外加了几项：

- 同时卡下限和上限：24 ± 1px、12 ± 1px，防止意外的双重间距；横向投影必须重叠。
- SG-01 每两张相邻资料卡都量；最后一张卡的外链用键盘聚焦后，焦点环（外伸 5px）不压到提醒。
- SG-02 题组内 12px，折叠、展开时到提醒都是 24px；手机项目用触摸轻点展开。
- SG-03 覆盖无记录、有记录（诊断第一题答错）、损坏后恢复三种状态，并打开、取消清除对话框。
- Token 守卫：`--sp-2 / 3 / 5 / 6 / 8` 仍是 8 / 12 / 24 / 32 / 64px，键盘焦点环仍是 2px 实线、偏移 3px。改 Token 掩盖不了问题。

## 4. surface-gap 规则

**什么算独立表面：**用计算样式判断，不靠类名白名单，新组件不登记也会被检查。条件是上下两条边框都看得见、至少 120 × 32px 的盒子。以下不算：

- 控件与控件组：`button`、`input`、`summary`、`label`，以及 `tablist`、`toolbar`、`radiogroup` 等及其内部（控件组一条是移植到 Tight Surface 时补上的，见第 7 节）；
- `min-height` 等于某个固定高度 Token（`--h-tag`、`--h-pill`、`--h-btn`……）的芯片、规格条和按钮，换行变高也不算；
- 不可见的元素：用 `checkVisibility()` 判断，折叠着的 `<details>` 里的内容也算不可见；
- 表格内部；
- 绝对或固定定位的浮层及其内部；
- 带 `[data-surface-attached]` 的有意贴合组（站内目前没有用到）。

**怎么配对：**先按外层表面分组。外层表面是最近的表面祖先，没有就是 `<main>`。同组里给每块找它正上方、横向重叠超过较窄者一半的最近一块。中间的无边框包装层（`.stack`、列表项……）不影响配对；只比较同一个 DOM 父节点，恰好会漏掉这次的三处缺陷。

**判定**（G = 下块顶边 − 上块底边，误差 1px；间距值从页面 Token 读取）：

| 情形 | 要求 | 依据 |
| --- | --- | --- |
| 任何层级 | 不重叠（G ≥ −1），不相接（G > 1） | 报告 §2.1、§8.2 |
| 同一列表的重复项（类型相同，且在共同父节点下的那一层包装结构也相同，如 `li > a.lab-card`） | G ≥ 6px | 原则 2 允许组件内部用刻度外的细间距；6px 大于焦点环外伸的 5px，与 Tight Surface v2.6.3 / 2.6.4 列表项间距一致 |
| 表面内部、类型不同 | G ≥ `sp-2` | 原则 2：组件内部 `sp-2`–`sp-4` |
| 页面一级（外层是 `<main>`）、类型不同或分属不同的组 | G ≥ `sp-5` | 原则 2：卡片与图表之间 `sp-5` |

**为什么同一列表的重复项不要求 24px：**报告提醒“不应把全站所有非 24px 间距直接判为缺陷”。Tight Surface 自己的重复项网格就用小间距（`.reflow-grid`、`.approve-opts` 都是 `sp-2`）。站内页面一级小于 24px 的配对逐一核对过，都属于这一类：首页与实验室列表的实验卡和课程卡 12px、首屏指标卡 12px、误区卡 12px、答辩题与评分卡 12px、相邻代码块 16px、复习与工作台统计卡 12px。“不同类型”且小于 24px 的配对，修复前只有报告的三处。

**发现并修正的误报：**第一轮全量运行时，检测器在 Gradient 学习率告警和 Ablation Workbench 导入的状态下报出 G = −533 到 −1094px 的“重叠”。实测原因是 Chromium 里折叠着的 `<details>` 只有 23px 高，内部数据表的 `getBoundingClientRect()` 却仍返回 549px 高的布局盒，而该表并不渲染（`checkVisibility()` 为 false）。检测器改用 `checkVisibility()` 判断可见性，并为此补了一个正反例。页面本身没有问题。

## 5. Red / Green 证据

复现方法（在修复提交上把三个源文件换回基准实现）：

```bash
git checkout d54d52f
git checkout 3371624 -- apps/web/src/routes/references.tsx apps/web/src/routes/assessment.tsx apps/web/src/components/pages/home.tsx
pnpm build && pnpm --filter @looplab/web exec playwright test surface-gap.spec surface-gap-detector   # Red
git checkout d54d52f -- apps/web/src && pnpm build && pnpm --filter @looplab/web exec playwright test surface-gap.spec surface-gap-detector   # Green
```

| 运行 | 结果 | 日志 |
| --- | --- | --- |
| Red：最终测试代码 + 基准实现 | **24 失败**，97 通过，17 跳过 | [`logs/red-baseline.txt`](evidence/ui-layout-fix/logs/red-baseline.txt) |
| Green：最终测试代码 + 修复 | 121 通过，17 跳过，0 失败 | [`logs/green-fixed.txt`](evidence/ui-layout-fix/logs/green-fixed.txt) |

Red 的 24 个失败正好是三处目标 × 两套主题 × 两个项目（桌面 1440、手机 390）：定点断言 12 个，失败信息都是 `应有 24px 净间距 … Received: 0`；全站扫描 12 个，失败信息都是 `touching G=0px（要求 ≥ 24px，页面一级）`，分别落在 `§ref-h`、`§as-defense-h`、`§admin-h`。其余 20 个路由的扫描，以及各处的标题间距、卡片间距和题组 12px 断言，在基准实现上都已通过。跳过的 17 个是检测器正反例与 Token 守卫，它们只在桌面项目运行。

Green 之后又把手机项目的展开和清除对话框改成触摸轻点（`tap()`），12 个定点用例重跑全部通过；最终全量运行见第 8 节。

## 6. 几何测量与全站回归

### 6.1 三处边界

测量用报告第 6 节的控制台脚本参数化后执行（`surface-gap.evidence.spec.ts`），每行都记录 G、横向投影、computed styles（display、row-gap、margin-block、边框、max-width、rect）、主题、视口、DPR、UA 和浏览器版本。完整数据：[`measurements-before.json`](evidence/ui-layout-fix/measurements-before.json)、[`measurements-after.json`](evidence/ui-layout-fix/measurements-after.json)，各 108 行。

| 缺陷 | 状态 | 覆盖 | 修复前 G | 修复后 G | 横向投影 | 目标 |
| --- | --- | --- | --- | --- | --- | --- |
| SG-01 | 默认 | 每个主题 9 种视口，Night / Day 共 18 次 | 0 | 24 | 288–583px | 24 ± 1 |
| SG-02 | 折叠 | 同上 | 0 | 24 | 288–583px | 24 ± 1 |
| SG-02 | 展开 | 同上 | 0 | 24 | 288–583px | 24 ± 1 |
| SG-03 | 无记录 | 同上 | 0 | 24 | 288–1112px | 24 ± 1 |
| SG-03 | 有记录 | 同上 | 0 | 24 | 288–1112px | 24 ± 1 |
| SG-03 | 损坏后恢复 | 同上 | 0 | 24 | 288–1112px | 24 ± 1 |

9 种视口：桌面项目 1440 / 1024 / 760 / 390 / 360 / 320（DPR 1），手机项目 390（Pixel 7 仿真，DPR 2.625，触摸），以及 1152 宽 DPR 1.25、720 宽 DPR 2。后两种用来模拟 1440 宽的窗口放大到 125% 和 200% 后的 CSS 布局，是等效视口，不是真实的浏览器缩放。

SG-02 修复后 `sameParent` 为 false：最后一题在内层 `.stack`（row-gap 12px）里，提醒在外层 `.stack.lg`（row-gap 24px）里。两块的间距由外层容器提供，这是有意的嵌套（报告 §6 注）。修复前，提醒的父节点是 `section`（display: block），提醒的 margin-block-start 为 0px。

### 6.2 前后截图

截图由运行中的页面自动截取，范围是交界处上下各约 120px。全部 24 张在 [`screenshots/`](evidence/ui-layout-fix/screenshots/) 下，命名为 `{before|after}-{编号}-{night|day}-{1440|390}.png`。下表是 Night 桌面：

| 编号 | 修复前 | 修复后 |
| --- | --- | --- |
| SG-01 | ![SG-01 修复前](evidence/ui-layout-fix/screenshots/before-SG-01-night-1440.png) | ![SG-01 修复后](evidence/ui-layout-fix/screenshots/after-SG-01-night-1440.png) |
| SG-02 | ![SG-02 修复前](evidence/ui-layout-fix/screenshots/before-SG-02-night-1440.png) | ![SG-02 修复后](evidence/ui-layout-fix/screenshots/after-SG-02-night-1440.png) |
| SG-03 | ![SG-03 修复前](evidence/ui-layout-fix/screenshots/before-SG-03-night-1440.png) | ![SG-03 修复后](evidence/ui-layout-fix/screenshots/after-SG-03-night-1440.png) |

Day 主题和手机 390px 的对照：[SG-01 Day 前](evidence/ui-layout-fix/screenshots/before-SG-01-day-1440.png) / [后](evidence/ui-layout-fix/screenshots/after-SG-01-day-1440.png)，[SG-02 手机 Day 前](evidence/ui-layout-fix/screenshots/before-SG-02-day-390.png) / [后](evidence/ui-layout-fix/screenshots/after-SG-02-day-390.png)，[SG-03 手机 Night 前](evidence/ui-layout-fix/screenshots/before-SG-03-night-390.png) / [后](evidence/ui-layout-fix/screenshots/after-SG-03-night-390.png)。其余在同一目录。

### 6.3 全站扫描覆盖

| 范围 | 状态 | 宽度 × 主题 | 结果 |
| --- | --- | --- | --- |
| 22 个路由 + 404 页 | 默认；全部展开（`<details>`、练习提示与答案、题卡提示） | 1440 / 1024 / 760（桌面项目）、390 / 360 / 320（手机项目）× Night / Day | 修复前只有三处目标页失败；修复后全部通过 |
| 实验室（`labs.spec`，13 个状态） | Attention 去掉掩码；MoE k > E 报错、Top-1 警告；Softmax 极端输入；Architecture 参数错误；Loop β = 0；Tensor 形状错误、广播说明；Gradient 学习率过大；Ablation 空状态、载入数据、非法 JSON、合成数据 | 1440 / 390 | 通过 |
| 关卡（`checkpoint.spec`，16 个状态） | 8 课交卷结果、逐题回顾展开 | 1440 / 390 | 通过 |
| 复习与评估（`phase3.spec`，5 个状态） | 复习判定后、今天没有到期、空状态、首页复习提醒、期末测验结果 | 1440 / 390 | 通过 |
| 首页诊断（`progress.spec`，3 个状态） | 判定与误区卡、追问判定与复习建议、记录损坏后恢复 | 1440 / 390 | 通过 |
| 逐课作答（`lessons-sweep.spec`，32 个状态） | 8 课每张题卡判定后；再把练习提示与答案全部打开 | 1440 × Night / Day | 通过 |
| 题卡（`quiz.spec`，1 个状态） | 提示与误区卡展开 | 1440 / 390 | 通过 |

各页面的结论与报告第 5 节的静态判断一致：课程、复习、实验室、模型工作台、404 页没有同类遗漏；独立复现与参考资料只有报告指出的那两处。这张表只说明相邻独立表面的间距，不是对全站视觉质量的完整认证。

## 7. Tight Surface 上游（v2.7.0，已发布）

**状态更新**：维护者同意后，下面的建议已实现并发布为 Tight Surface v2.7.0：[PR #2](https://github.com/meetrust/tight-surface/pull/2)（提交 `1944f8e`）已合并为 [`36bda3a`](https://github.com/meetrust/tight-surface/commit/36bda3aff99758fa5a70d9b6990b66586c2061db)，标签 `v2.7.0` 指向它。第一轮研发记录将 claude.ai 上的页面和技能标记为已同步；PHASE 02-B 的复验范围是仓库源文件与 Git 版本。实际落地的内容：

- 设计说明、原则 2、验收清单与技能写入间距归属规则；
- `page_check.py` 新增 `surface-gap`（FAIL），29 个组件预览同样检查；
- `tools/page_check_test.py` 有 20 个夹具页面，已加入 `npm run check`。

验证结果：

- `npm run check` 全部 0 问题；
- LoopLab 修复后 46 次运行（22 个路由与 404 页 × 两套主题）全部 0 FAIL、0 WARN；
- 换回修复前的实现后，三个页面在两套主题下各报 1 个 surface-gap FAIL，正好是 SG-01 / 02 / 03。

移植时在 Tight Surface 的 SlideTabs 预览上发现一处误报：分段标签栏 `role="tablist"` 被当成了内容表面。检查器改为把控件组（`tablist`、`toolbar`、`radiogroup`、`menubar`、`menu`、`listbox`）与单个控件一并排除。LoopLab 的检测器同步了这条规则并加了一个正例，同步后全量 E2E 为 406 通过、34 跳过、0 失败（[`logs/e2e-full-v2.7-sync.txt`](evidence/ui-layout-fix/logs/e2e-full-v2.7-sync.txt)）。

下面是原先提交审阅的建议，保留作记录。

**规范层**：在 `design-system/README.md`“间距与布局”加一条，大意如下（不是现有原文）：

> 纵向相邻的独立表面（卡片、图、提醒、折叠项）由同一个布局容器提供间距：页面一级、不同类型或不同组之间用 `sp-5`；同一列表的重复项按组件内部规则取值，但不小于焦点环外伸距离 + 1px。容器的 `gap` 只作用于直接子项，组外的兄弟节点必须由共同父级提供间距。组件自身不带外边距；有意贴合的组合要显式声明。

**QA 层**：`qa.md` 增加 `surface-gap` 条目，`tools/page_check.py` 增加同名检查，规则与第 4 节相同：

- 严重级别：相接、重叠，以及页面一级不同类型小于 `sp-5`，判 FAIL；
- 把 `surface-gap.ts` 中的 `scanSurfaceGaps` 函数体放进 `PAGE_JS` 即可，它是自包含的页内函数；
- 误报策略：
  - 用 `checkVisibility()` 排除不可见元素，含折叠的 `<details>`；
  - 用固定高度 Token 排除芯片与按钮；
  - 排除控件、表格内部和浮层；
  - 有意贴合的组合用 `data-surface-attached` 显式豁免，不做全局忽略。
- fixture：照搬 `surface-gap-detector.spec.ts` 的 16 个正反例。它们覆盖报告 §8.2 列的全部类型（正确 24px、相接、负间距、跨包装层、合法嵌套、声明的贴合组、并排、隐藏、窄屏重排、两套主题），另外覆盖重复项、焦点环距离、表面内部相接、折叠的 `<details>`、控件与芯片。

**必要性**：v2.6.4 的 `page_check.py` 在修复前的三个缺陷页面上是 0 FAIL、0 WARN（第 8 节）。`row-align`、`blank`、`section-gap` 都量不到同一章节内上下两块表面之间的净间距。

**当时的版本建议**为将新增检查纳入 v2.7.0。现已随 v2.7.0 发布，见第 7 节。LoopLab 的共享候选迁移另见 [PHASE 02-B 研发记录](ui-layout-hardening.md)。

## 8. 工程检查

| 命令 | 结果 | 日志 |
| --- | --- | --- |
| `pnpm check`（Oxlint、Oxfmt、tsc、Vitest、构建） | 退出码 0；lint 0 警告；格式一致；core 与 web 类型检查通过；Vitest core 98 项、web 197 项通过；生产构建成功（有一条修复前就存在的分块体积提示：`index` 511.78 kB 超过 500 kB，与本次无关） | [`logs/pnpm-check.txt`](evidence/ui-layout-fix/logs/pnpm-check.txt) |
| `pnpm test:e2e`（`d54d52f`，全量，桌面 1440 + 手机 390 两个项目） | 405 通过、33 跳过（手机项目上按设计跳过的逐课作答 16 项、检测器正反例 16 项、Token 守卫 1 项）、0 失败，用时 15.2 分钟 | [`logs/e2e-full.txt`](evidence/ui-layout-fix/logs/e2e-full.txt) |
| `python3 tools/page_check.py`（Tight Surface v2.6.4），22 个路由 + 404 页 × Night / Day × 1440 / 390 / 320 | 46 次运行全部 0 FAIL、0 WARN | [`logs/page-check.txt`](evidence/ui-layout-fix/logs/page-check.txt) |
| 同一检查器跑修复前的 `/`、`/assessment`、`/references`（Night） | 0 FAIL、0 WARN：现有检查发现不了这类缺陷 | [`logs/page-check-baseline.txt`](evidence/ui-layout-fix/logs/page-check-baseline.txt) |
| axe（`a11y.spec`、`lessons-sweep.spec` 等，两套主题） | 包含在上面的全量 E2E 里，零违规 | 同上 |

E2E 总数从 284 项增加到 438 项（含按设计在手机项目上跳过的 33 项）。

## 9. 验收矩阵与未验证项

| 维度 | 已验证 | 未验证或受限 |
| --- | --- | --- |
| 宽度 | 1440、1024、760、390、360、320；Night / Day | — |
| 浏览器 | Chromium 153（Playwright） | **WebKit、Firefox 未测**：`playwright install webkit` 下载在本环境被网络策略拦截（`Download failure`），Firefox 走同一下载源 |
| 真机 | — | **macOS Safari、iOS Safari 未测**。可在 Safari 开发者工具的控制台运行报告第 6 节的脚本，三处应得到 `gapCssPx: 24` |
| 缩放 | 125% / 200% 的等效视口（1152 宽 DPR 1.25、720 宽 DPR 2） | 真实的浏览器缩放未测 |
| 键盘 | 最后一张资料卡外链的焦点环不压到提醒；焦点环规格守卫 | — |
| 触屏 | Pixel 7 仿真下用 `tap()` 展开答辩题、打开并取消清除对话框 | 真机轻点未测 |
| 动效 | 定点与全站扫描在减弱动效下运行；原有用例中的动态状态扫描用默认动效，等有限次动画播完再测 | — |
| 无障碍 | axe 零违规（两套主题，含判定后与关卡状态） | axe 零违规不等于完全符合 WCAG |

检测器本身的边界：

- 只看上下边框都可见的盒子，只有底色、没有边框的面板不在范围内；
- 文字与表面之间的距离不在范围内；
- 横向并排的间距不在范围内，由 `row-align` 和网格 `gap` 负责；
- 判定依赖 Chromium 的布局。

## 10. 完成定义对照

- [x] SG-01 / 02 / 03 修复：在规定的主题、视口和可验证状态下都是 24 ± 1px（108 次测量全部是 24）。
- [x] 资料卡之间 24px 保持；答辩题组内 12px 保持（折叠与展开）；热力格与清除记录行为不变。
- [x] 章节标题到第一块表面仍是 32px，没有双重间距；Note 的文案、图标、颜色、圆角、描边、75ch 宽度和语义不变。
- [x] 每处缺陷都有修复前失败、修复后通过的几何测试；全站扫描跨过包装层，不依赖类名。
- [x] 全站同类扫描完成。动态状态、双主题、响应式、键盘、触屏仿真和 axe 都有记录；跨浏览器与真机见第 9 节的未验证项。
- [x] 构建、代码质量和测试检查全部通过；环境阻塞的项目已单列。
- [x] 上游改进以建议形式提交（第 7 节），没有改动 Tight Surface 仓库，也没有改动基础 Token。
- [x] 修复提交、测试日志、几何记录、前后截图和剩余问题都已交付。
