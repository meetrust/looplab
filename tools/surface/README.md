# 相邻表面共享契约

适用版本为 Tight Surface v2.8.0。P2 固定交验来源及迁移说明见[候选接入契约](CANDIDATE.md)。

`engine.js` 是 Tight Surface 表面间距规则的唯一实现。规则原文见 `design-system/README.md` 的“间距与布局”和 `design-system/qa.md` 的“相邻表面”。所有工具执行的都是这一份字节：

| 适配器 | 位置 | 调用方式 |
| --- | --- | --- |
| page_check、组件预览检查 | `tools/surface_engine.py` | `page.evaluate(engine.js 原文)`，再调用 `scan(options)` |
| 共享契约（Python） | `tools/surface_contract_test.py` | 同上 |
| LoopLab 等消费方（TypeScript） | 按 SHA-256 固定的副本 + Playwright 适配器 | 同一份字节，消费方的锁定文件记录上游提交与哈希 |

适配器只负责传选项、把结果转成各自的输出格式，不得自带判定。

## 选项

| 选项 | 默认 | 说明 |
| --- | --- | --- |
| `root` | 无，必填 | 必填 CSS 选择器，取文档顺序第一个匹配作为实际根。缺省、无效或无匹配时为 `blocked`。页面检查默认显式传入 `main`，组件预览传入 `#wrap`。`root: "main"` 同时将同文档中渲染在主区外的可见对话框作为独立作用域 |
| `mode` | `strict` | `fallback` 只用于不是 Tight Surface 的页面：缺失的间距 Token 用默认值补上，结果带 `mode: "fallback"`，不能算作严格通过 |
| `required` | `[]` | 必须参与检查的表面选择器。整个扫描中的每个匹配实例均须参与，未参与的实例分别报 `required-missing`。零匹配的选择器报一次，子域不重复要求其他域的匹配项 |
| `forceVisibilityFallback` | `false` | 测试用：不调用 `checkVisibility()`，走兼容路径。两条路径的结果必须一致 |

## 声明（data 属性）

| 属性 | 放在 | 含义 |
| --- | --- | --- |
| `data-ts-surface="card｜figure｜note｜code｜drill｜table｜panel｜tile｜stat｜callout｜custom"` | 组件根节点 | 独立内容表面及其稳定类型。声明后不受推断阈值限制：只有底色、只有上下边框、小于 120 × 32、定位盒都照常检查。`none` 表示明确不是表面 |
| `data-ts-role="chip｜control｜control-list｜marks｜decoration"` | 元素或容器 | 不是内容表面的角色：芯片、控件、控件列表（其直接子项是控件行）、图表标记（其后代都是标记）、装饰。每次使用都会出现在排除清单里 |
| `data-ts-repeat-group="名字"` | 重复列表容器 | 同一个 DOM 容器里、类型相同（`data-ts-surface` 相同）的直接成员是同一组重复项。名字只用于诊断，两个容器即使同名也不是同一组 |
| `data-ts-gap="sp-N"` 或 `"sp-N sp-M"` | 布局容器 | 该容器的直接子项（内容或表面）之间的间距，行、列各一个值，只能取 `sp-1`–`sp-9`。目标容差与适用语义下限取交集，见下文 |
| `data-ts-scope`、打开的原生 `<dialog>`、`role="dialog"`、`role="alertdialog"` | 叠层根 | 独立扫描根：外层扫描不与它比较，内部单独扫描，结果在 `scopes` |
| `data-surface-attached` | 贴合组合的容器 | 合法同轴接缝豁免。每次豁免都记入 `exemptions`，见下文 |
| `data-ts-label` | 任意 | 诊断用的标签，替代默认的文字摘要 |

## 分类顺序

候选是带声明的元素、上下边框都可见的盒子、只有底色的大盒子，以及 Tight Surface 自带的芯片和按钮类。每个候选按下面的顺序处理，结果只有三种：参与检查、排除（带理由）、未分类（带理由）。

1. **不可见**：`hidden` / `folded`。可见性用 `checkVisibility()` 判断，兼容路径逐级检查 `display`、`opacity`、`content-visibility` 和自身的 `visibility`。折叠的 `<details>` 只保留 `summary`。
2. **`data-ts-surface="none"`**：排除。
3. **角色**：`data-ts-role`，图表标记，控件列表的行，控件及其内部（含 `label`），控件组本身（`tablist`、`toolbar`、`radiogroup`、`menubar`、`menu`、`listbox`），表格内部，Tight Surface 芯片（`.lvl .rel .tk .st .k-chip .specs > div`）与按钮（`.btn .act .fbtn .copy`）。
   - 控件组只排除它自己，后代照常分类。
   - 同时声明了表面的，给出 `conflict` 诊断。
4. **完全裁剪**：在 `overflow: hidden / clip` 或 `contain: paint` 的祖先之外，可见盒为空。滚动容器（`auto` / `scroll`）不裁剪。部分裁剪按可见部分计算，并标记 `partial`。
5. **显式声明的表面**：参与。
6. **推断**：
   - 绝对或固定定位的盒子，排除（`layer`）；
   - 纯 `inline` 的盒子，排除；
   - 边框颜色浏览器无法解析，未分类（`unknown-color`）；
   - 上下边框都可见，左右至少一边可见，且至少 120 × 32，参与；
   - 只有上下边框，未分类；
   - 只有底色：可聚焦的元素（链接、按钮等）排除为 `interactive-fill`，那是控件的高亮状态，例如目录的当前项；其余未分类；
   - 其余排除（`partial-border` 或 `too-small`）。

固定高度 Token（`min-height: var(--h-*)`）不是排除依据：100px 高的内容卡用了 `min-height: var(--h-filter)` 仍然是内容卡。颜色可见性看浏览器实际绘制出的 alpha，所以 `oklch`、`lab`、`color(display-p3 …)`、`color-mix` 的结果都能处理；无法解析的颜色不会被当作可见，也不会被当作透明。

## 规则

| 规则 | 范围 | 判定 |
| --- | --- | --- |
| `surface-overlap` | 同一作用域内任意两块非嵌套表面 | 可见盒在两个轴上的交集都大于 1px，即为重叠。不要求顶边先后，也不要求横向重叠过半；每对只报一次 |
| `surface-gap` | 同一外层表面里，每块表面与正上方最近的一块（横向投影重叠至少为较窄者的一半） | 相接或过近，见下表 |
| `surface-inline-gap` | 同一外层表面里，每块与左侧最近的一块（纵向投影重叠至少一半） | 相接失败，合法 Attached 接缝除外。同组重复内容和表面内部使用 `sp-2`。页面一级无统一横向 Token 下限 |
| `surface-contract` | 声明与必需表面 | `gap-mismatch`、`declared-below-floor`、`illegal-token`、`token-missing`、`invalid-role`、`invalid-type`、`required-missing`、`untyped-repeat-member` 和 `ambiguous-list-member`（警告） |
| `surface-focus` | 可聚焦表面和 `data-ts-role="control-list"` 的相邻项 | 实测间距严格大于焦点环外伸的 5px |
| `surface-classification` | 候选 | `unclassified`、`conflict`、`unsupported-geometry`（警告：`clip-path`、`mask`、旋转或斜切按边框盒近似） |

| 关系 | 纵向下限 | 横向下限 |
| --- | --- | --- |
| 页面一级独立表面 | `sp-5` | 防止相接、碰撞和焦点隐患 |
| 同一重复内容组 | `sp-2` | `sp-2` |
| 同一表面内部 | `sp-2` | `sp-2` |
| 控件列表 | 严格大于 5px | 严格大于 5px |

显式重复组的成员须共用直接 DOM 父节点及稳定类型。原生 `ul` / `ol` 的直接 `li` 路径兼容单个内容根。一个 `li` 中存在多个根表面时给出可定位诊断。实际空隙中有可见正文或替换内容时，表面对可判为 `separated`。

设 T 为合法声明目标，F 为适用语义下限，G 为实测距离。存在 F 时要求 `T ≥ F`，并检查 `max(T - 1, F - 0.1) ≤ G ≤ T + 1`。无 F 时检查 `T - 1 ≤ G ≤ T + 1`。声明只测实际直接布局子项。仅当轴、两个 DOM 实例及实测间隔一致时合并判定。包装盒及裁剪产生的其他表面间隔继续执行自身的检查。相接线为 `|G| ≤ 1`，二维碰撞和适用的焦点距离规则独立执行。数学阈值使用 CSS px。浏览器按布局单位取整，DPR 不改变阈值。

Attached 要求同父节点直接成员、同轴实际邻接、没有其他真实布局成员挡在接缝之间、明确接缝方向，以及正交投影至少重合较短投影的 50%。至少一侧对应的实际迎面边框可见。负间距不得超过可见迎面边框所允许的接缝宽度。满足其余条件时允许 0–1px 的正间距。透明边框、正交方向边框和角部碰撞均不能证明合法接缝。使用 `border-image` 的边缘缺少绘制证明，接缝按常规规则检查。配对豁免保留轴、DOM 实例、实测重叠、迎面边框和投影比例。

## 结果

Raw 结果采用 schema 2。顶层 `options.root` 为输入选择器，`scope.id` 为实际根的文档级 CSS 路径。每个 `scopeStatus` 记录当前域状态，`status` 按子域聚合。告警与诊断提供 `nodeSelector` 和 `scopeId`；无匹配实例的 Required 项保留输入选择器和缺失原因。表面保留作用域内路径、文档选择器、原始边框盒 `rawRect`、有效可见盒 `rect` 及 `clipper` / `clips`。Required 按实例记录遗漏。嵌套域与 Portal 在 `scopes`。

`pairs` 记录表面对的实例、关系、轴、间距、投影、下限、规则和判定。`controlPairs` 记录执行过的控件几何配对及其通过或失败，`coverage.executedRules` 给出已执行规则。控件行几何通过之后仍须在产品上进行实际键盘焦点验证。`exemptions` 保存 Attached 证据。

| `status` | 含义 |
| --- | --- |
| `blocked` | 缺根、缺必要 Token、选项无效 |
| `fail` | 几何或声明义务失败 |
| `review` | 有未分类候选或未解决诊断 |
| `not-applicable` | 作用域没有适用的规则，例如只有零或一行控件且无其他规则 |
| `pass` | 已检查适用规则，全部通过 |

`normalize(result)` 保留共享 Golden 的既有结构。表面使用标签、数值保留一位小数、排序固定。DOM 节点身份、真实可见几何、接缝证据与控件成功配对使用独立 raw 断言。严格 CLI 独立检查每一作用域的状态。明确批准的 N/A 须记录理由和实际覆盖，报告仍保留 N/A。详见[候选接入契约](CANDIDATE.md)。

## 共享契约与防漂移

| 文件 | 作用 |
| --- | --- |
| `fixtures.json` | 187 个夹具页面，每个都有来源、视口、主题、选项、手写期望及适用的审查编号（`qa`）；另有阈值边界表与颜色表。期望里的问题写成 `规则:判定:A->B`，A、B 是标签，没有配对的契约问题两端写 `-` |
| `golden.json` | 每个夹具的完整标准化输出，两个适配器都必须逐字一致 |
| `manifest.json` | 引擎、规则集、夹具版本，以及 `engine.js`、`fixtures.json`、`golden.json`、`CANDIDATE.md`、本文件的 SHA-256（不含自身） |

- **上游检查**：`python3 tools/surface_contract_test.py` 会核对手写期望、golden、兼容路径一致性、阈值与颜色表，并校验 manifest。修改规则时，先改夹具期望，再由维护者审阅 golden 的差异。
- **消费方**：按上游提交固定这些文件，加上 `manifest.json`。
  - 常规检查（不联网）：校验本地副本与锁定哈希一致，并在消费方的适配器上跑同一份夹具，要求逐字等于 `golden.json`。
  - 更新时：从指定的上游提交取文件，核对上游 manifest 与提交内容一致。

## 限制

- **只看纵向和横向的直接相邻**：正文与表面之间的距离只在声明了 `data-ts-gap` 的容器里检查，不是通用的文字排版检查。
- **未声明的表面靠推断**：只有底色的面板、只有上下边框的盒子、未声明的定位盒都不会被推断为表面，只会以未分类或排除的形式出现在覆盖记录里。
- **复杂几何只做近似**：`clip-path`、`mask`、旋转或斜切按边框盒近似，并给出警告；不处理 shadow DOM 或 iframe 内部。当前几何也不覆盖形状裁剪、圆角可画区域及真实焦点环遮挡。
- **单次扫描、只看当前状态**：折叠内容、对话框、告警等动态状态，需要由调用方先进入相应状态再扫描。
