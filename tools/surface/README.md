# surface engine：独立表面间距的唯一实现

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
| `root` | 无，必填 | 扫描根的 CSS 选择器。缺省或找不到时状态为 `blocked`，不会自动退回 `body`。页面检查用 `main`，组件预览用 `#wrap` |
| `mode` | `strict` | `fallback` 只用于不是 Tight Surface 的页面：缺失的间距 Token 用默认值补上，结果带 `mode: "fallback"`，不能算作严格通过 |
| `required` | `[]` | 必须参与检查的表面选择器；没有参与（找不到、被排除、未分类）时报 `required-missing` |
| `forceVisibilityFallback` | `false` | 测试用：不调用 `checkVisibility()`，走兼容路径。两条路径的结果必须一致 |

## 声明（data 属性）

| 属性 | 放在 | 含义 |
| --- | --- | --- |
| `data-ts-surface="card｜figure｜note｜code｜drill｜table｜panel｜tile｜stat｜callout｜custom"` | 组件根节点 | 独立内容表面及其稳定类型。声明后不受推断阈值限制：只有底色、只有上下边框、小于 120 × 32、定位盒都照常检查。`none` 表示明确不是表面 |
| `data-ts-role="chip｜control｜control-list｜marks｜decoration"` | 元素或容器 | 不是内容表面的角色：芯片、控件、控件列表（其直接子项是控件行）、图表标记（其后代都是标记）、装饰。每次使用都会出现在排除清单里 |
| `data-ts-repeat-group="名字"` | 重复列表容器 | 同一个 DOM 容器里、类型相同（`data-ts-surface` 相同）的直接成员是同一组重复项。名字只用于诊断，两个容器即使同名也不是同一组 |
| `data-ts-gap="sp-N"` 或 `"sp-N sp-M"` | 布局容器 | 该容器的直接子项（内容或表面）之间的间距，行、列各一个值，只能取 `sp-1`–`sp-9`。按目标值 ±1px 检查，并且不得低于它所分隔内容的下限 |
| `data-ts-scope`；`role="dialog"`、`role="alertdialog"` | 叠层根 | 独立扫描根：外层扫描不与它比较，内部单独扫描，结果在 `scopes` |
| `data-surface-attached` | 贴合组合的容器 | 只豁免直接成员之间、不超过边框宽度的接缝；超出的重叠照常报告，每次豁免都记入 `exemptions` |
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
| `surface-inline-gap` | 同一外层表面里，每块与左侧最近的一块（纵向投影重叠至少一半） | 相接一律失败；重复组之间不得小于 `sp-2`；其余并排表面不设下限（由布局决定），声明了 `data-ts-gap` 的按声明检查 |
| `surface-contract` | 声明与必需表面 | `gap-mismatch`、`declared-below-floor`、`illegal-token`、`token-missing`、`invalid-role`、`invalid-type`、`required-missing`、`untyped-repeat-member`（警告） |
| `surface-focus` | `data-ts-role="control-list"` 的相邻项 | 间距必须大于焦点环外伸的 5px |
| `surface-classification` | 候选 | `unclassified`、`conflict`、`unsupported-geometry`（警告：`clip-path`、`mask`、旋转或斜切按边框盒近似） |

**下限**：

| 关系 | 下限 |
| --- | --- |
| 页面一级的不同表面、不同组（纵向） | `sp-5` |
| 同一组重复项：声明的组，或 `ul` / `ol` 的直接列表项 | `sp-2` |
| 同一表面内部 | `sp-2` |
| 控件列表 | 大于 5px（焦点安全，不是间距 Token） |

两块之间隔着正文或替换元素（文字、图片、控件）时判为 `separated`，不算直接相邻。由声明了 `data-ts-gap` 的容器分隔的两块判为 `declared`，只在契约阶段检查一次，同一处几何问题不会算两次。

**三种容差分开**：

| 判定 | 容差 |
| --- | --- |
| 相接 | \|间距\| ≤ 1px |
| 声明的目标值 | 目标值 ±1px（声明 24 接受 23–25） |
| 下限 | 只留 0.1px，吸收布局单位的取整，所以 7px 过不了 8px 的下限 |
| 焦点安全 | 必须严格大于 5px，没有容差 |

DPR 不改变这些 CSS px 阈值。

## 结果

`scan()` 返回 `schemaVersion`、`engineVersion`、`ruleSetVersion`、`mode`、`tokens`、`constants`、`coverage`、`pairs`、`exemptions`、`issues`、`diagnostics`、`scopes` 与 `status`。

- **`coverage`**：
  - 候选数，参与检查的表面（`source` 为 declared 或 inferred；有 `type`、`outer`、`group`、可见盒、`partial`、`focusable`）；
  - 排除项与按理由的计数，未分类项；
  - 缺失的必需表面，配对数，声明容器数。
- **`pairs`**：每一对都有：
  - 稳定的 `pairId`、两端 `id`（从扫描根起的 `:nth-child` 路径）与标签；
  - 轴、关系（independent、repeat、nested、cross）；
  - 间距、两轴投影、下限、规则与判定（`ok`、`touching`、`too-close`、`overlap`、`focus-unsafe`、`separated`、`declared`、`attached-seam`）。

| `status` | 含义 |
| --- | --- |
| `blocked` | 缺根、缺 Token、选项无效 |
| `fail` | 有任何 FAIL |
| `review` | 有未分类候选或警告 |
| `not-applicable` | 少于两块表面，也没有声明或必需项 |
| `pass` | 以上都不是 |

`blocked`、`review`、`not-applicable` 都不是通过。嵌套作用域的状态会并入外层。

`normalize(result)` 把结果转成可比较的形式：用标签代替路径，数值保留一位小数，排序固定。两个适配器对同一夹具必须产出完全相同的标准化结果。

## 共享契约与防漂移

| 文件 | 作用 |
| --- | --- |
| `fixtures.json` | 117 个夹具页面，每个都有来源、视口、主题、选项、手写期望和对应的审查编号（`qa`）；另有阈值边界表与颜色表。期望里的问题写成 `规则:判定:A->B`，A、B 是标签，没有配对的契约问题两端写 `-` |
| `golden.json` | 每个夹具的完整标准化输出，两个适配器都必须逐字一致 |
| `manifest.json` | 引擎、规则集、夹具版本，以及 `engine.js`、`fixtures.json`、`golden.json`、本文件的 SHA-256（不含自身） |

- **上游检查**：`python3 tools/surface_contract_test.py` 会核对手写期望、golden、兼容路径一致性、阈值与颜色表，并校验 manifest。修改规则时，先改夹具期望，再由维护者审阅 golden 的差异。
- **消费方**：按上游提交固定这四个文件，加上 `manifest.json`。
  - 常规检查（不联网）：校验本地副本与锁定哈希一致，并在消费方的适配器上跑同一份夹具，要求逐字等于 `golden.json`。
  - 更新时：从指定的上游提交取文件，核对上游 manifest 与提交内容一致。

## 限制

- **只看纵向和横向的直接相邻**：正文与表面之间的距离只在声明了 `data-ts-gap` 的容器里检查，不是通用的文字排版检查。
- **未声明的表面靠推断**：只有底色的面板、只有上下边框的盒子、未声明的定位盒都不会被推断为表面，只会以未分类或排除的形式出现在覆盖记录里。
- **复杂几何只做近似**：`clip-path`、`mask`、旋转或斜切按边框盒近似，并给出警告；不处理 shadow DOM 内部。
- **单次扫描、只看当前状态**：折叠内容、对话框、告警等动态状态，需要由调用方先进入相应状态再扫描。
