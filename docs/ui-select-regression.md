# LoopLab 原生下拉控件全站复核

2026-12-05 · 本地生产构建复核

## 基准与复现

- 研发基准为 PHASE 03 验收后的 main `17f1b8ab33886b4bc57950c0d97d9662eb200aea`，Git Tree `cd7ef53242a39eb99df1b0eec06e830c7ceabab2`。
- Red 使用上一轮本地预览构建。该构建已修复预算表文字重叠，并为「正式研究分片」单独调整过箭头。Green 在同一基准的独立检出上完成生产构建。
- 在 `/workbench` 载入正式研究后，「查看 Run」出现浏览器原生箭头贴近右边框。源代码盘点表明，结果区的四处选择器共用输入框样式，但仍由各浏览器定位原生箭头。前一轮的样式只命中分片入口。

## 覆盖范围

TSX 生产源码原有 5 处原生下拉。它们由同一个实验组件嵌入 `/workbench`、`/lab/ablation` 和 `/learn/day7`。全站选择器搜索也检查了自定义 `combobox`、`listbox`、`datalist` 和 JavaScript 创建选择控件的入口。原始盘点只发现以下 5 处。

| 控件 | 呈现条件 |
| --- | --- |
| 正式研究分片 | 实验入口始终显示 |
| 路由负载（选择一组 MoE 运行） | V1 有路由记录时显示 |
| 对照与分层 | V2 有可呈现的对照时显示 |
| 评估数据划分 | V2 显示。Validation 可选，Test 取决于数据 |
| 查看 Run | V2 单 Run 明细 |

## 修订与回归门禁

五处调用都经 `NativeSelect` 渲染原生 `<select>`。共享样式用 Tight Surface 的 `--sp-3` 设置箭头盒距，使用 `--icon-menu` 设置箭头尺寸，并预留 40 CSS px 的文本尾部空间。长标签在收起状态可省略，选项和可访问名称保留完整内容。图标从可访问树中隐藏，也不拦截指针。焦点仍由原生控件接收，强制色使用系统 `ButtonText`。

`native-select.spec.ts` 检查生产 TSX 下拉由共享入口渲染，并在三个入口测量五处控件的边距、垂直对齐、文字留白和箭头区域命中。用例操作实际分片、对照、数据划分、缺失终点的 Run，以及 V1 路由内容，并核对页面没有新增横向滚动。

## 专项 Red / Green

| 检查 | Chromium 159.0.8154.6 | WebKit 27.2 |
| --- | --- | --- |
| Red 页面回归 | 6 项失败，退出码 1 | 6 项失败，退出码 1 |
| Red 四处漏修箭头，可见像素距右边 | 约 3 CSS px | 约 7 CSS px |
| Green 专项回归，含生产源码检查 | 8/8 通过，退出码 0 | 8/8 通过，退出码 0 |
| Green 三入口 × 五控件 × 两视口 | 30 处均为 12 CSS px 箭头盒距、13 CSS px 文本预留至箭头盒 | 30 处均为 12 CSS px 箭头盒距、13 CSS px 文本预留至箭头盒 |
| Tight Surface 共享契约 | 187/187 通过 | 187/187 通过 |

Red 使用同一份新增测试运行旧生产页面。两个引擎各有 2 项源码检查通过，因为它们读取的是已经迁移的工作区。六项实际页面回归全部失败，原因可从原始几何附件和日志追溯。箭头盒边距由 DOM 几何测量，可见线条间距由截图像素测量，两者使用各自的测量边界。

320px 补测使用 Chromium 的系统强制色模拟。长 Run 选项可选中，黑色箭头在白底可辨认，焦点轮廓为 2 CSS px，箭头位置仍命中原生控件。940px 预算表复跑在两浏览器均通过。20 行 Run 与状态文字互不重叠，配置数值保持完整，横向滚动可以到达末列。

## 全站运行结果

- Chromium 和 WebKit 各访问 22 条产品路由。619px 日间和 390px 夜间各跑一轮，另含两次 404 核对，每个引擎共 46 次页面盘点。下拉仅出现在上述三个实验入口。
- 每个引擎另完成 78 个数据状态。覆盖初始、内置与外部 V1、无路由的单 Run V1、六个正式 V2 分片、外部导入正式 V2 副本、03-B 的 Python V2 对照与 standalone。每个引擎在页面盘点与数据状态中合计记录 252 个可见下拉实例，两个布局各 126 个，全部命中共享样式。五种控件在双主题、双引擎的 20 张截图中，可见箭头线条距边框均约 16 CSS px。
- 320px 夜间下，另在每个引擎复验三个入口的五类控件。实际选择最长选项，并在箭头中心发送指针操作。15/15 都由原生 `<select>` 接收，按 Esc 后保持已选值，页面宽度保持 320 CSS px。
- 独立盘点的首轮 Red 每个引擎有 6 个夹具断言错误，均来自同一旧 V2 夹具。探针预期只有 Validation，原始夹具还有 Test 分层。检查原件后，探针按实际 `testLevels` 判断。首轮 Green 并行扫描以 5 秒观察窗口等待分片链接，Chromium 有 15 个、WebKit 有 5 个状态超时。按既有产品用例的 10 秒观察窗口降低并发复跑后，两个引擎各完成全部 78 个状态，错误数均为 0。首次超时集中在三个体积较大的 Vartrack 分片，当中成功复跑耗时最长约 1.47 秒。原始异常和成功复跑均保留。永久回归的边距断言保持相同标准。

## 工程门禁与复跑

| 命令或检查 | 结果 |
| --- | --- |
| `pnpm check` | 退出码 0，含 Tight Surface 来源锁、lint、格式、类型、生产构建及 388 项单测 |
| `pnpm typecheck:fast` 与 `git diff --check` | 均退出码 0 |
| `pnpm test:surface-contract --browser chromium` / `--browser webkit` | 各 187 个契约条目通过，退出码 0 |
| `pnpm --filter @looplab/web exec playwright test native-select.spec.ts` | Green 两引擎各 8 项通过，退出码 0 |
| `pnpm --filter @looplab/web exec playwright test research-workbench.spec.ts tight-surface.spec.ts` | 两引擎各 106 项通过，退出码 0 |

本机使用 macOS arm64、Node `v24.4.1`、pnpm `10.34.9` 和 Playwright `1.65.1`。浏览器测试设置 `PW_BASE_URL=http://127.0.0.1:4174`，WebKit 同时设置 `PW_BROWSER=webkit`。两个浏览器使用各自本机缓存。归档副本的 `evidence/` 保存原始日志、复验 JSON、截图与 `SHA256SUMS`。`site-green-summary.json` 列出实际路由和像素测量，`native-select-green-summary.json` 列出专项几何结果，`source-SHA256SUMS` 固定生产改动和新增回归文件。

修复保留在独立检出，以本地 `4174` 生产构建供复验，工作区改动尚未提交。`4173` 提供已验收基准对照。原始研究数据、锁定依赖、Tight Surface v2.8.0 来源锁和 Golden 均通过差异核对。本轮浏览器结果覆盖桌面引擎和窄屏模拟，iOS Safari 真机与物理触屏仍列入 PHASE 07。
