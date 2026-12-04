# 当前实现状态（2026-12-04）

## PHASE 03-D 科研成果呈现与交验

Workbench 支持冻结的 V2 正式研究、外部 V1/V2 导入和 V1 历史 smoke。03-D 在原研发分支实施，沿用 Draft PR #4。固定候选交验后由主对话独立复核，再按单独授权处理合并。iOS Safari 真机与物理触屏为 PHASE 07 的公开上线门禁。 [交换与呈现 ADR](decisions/0009-research-workbench.md) · [研发路线图](roadmap.md)

## PHASE 03-C 正式消融与内部验收

主对话已关闭本子阶段，依据本机受控原件审计、独立回执、真实权重核验、独立复算及双语言校验。主对话对私有 Test 原文及逐例生成轨迹的访问范围有限。Release `79a999a8dc26210b22b4324fe888fa3c20726f0a` 固定 90 条逻辑 Run，89 个第 300 步终点，1 个资源上限终止。唯一主要对照的预注册正向假设未获支持。 [研究来源](evidence/scientific-rigor/phase-03d/sources.md) · [03-C CI](https://github.com/meetrust/looplab/actions/runs/47165202614)

## PHASE 03-B 数据、评估与可复现训练

主对话独立验收通过。数据、生成、检查点与实验交换版本见 [ADR 0008](decisions/0008-experiment-protocol-v2.md)。真实 CPU smoke 用于验证流程与恢复等价性。

## PHASE 03-A 数学契约与计算预算

主对话独立复验通过。[science-contract-v2](decisions/0007-science-contract-v2.md) 定义存储参数、共享执行、实际形状完整矩阵估算及理论因果三角估算。训练按成功更新记录处理、非 PAD、监督、填充、样本和预算。历史 Workbench 数据依原口径显示，八条旧记录及其适用说明见 [实验方法](experiments.md)。

03-A 核验覆盖最小 CPU 优化更新及实际参考模型参数计数。 [阶段索引](scientific-rigor.md)

## PHASE 02-B 正式来源同步

LoopLab 固定 Tight Surface 正式版 `v2.8.0`，标签解析为 `498c6c44cbc69cda352ee11309e080d9dff8d898`，其文件树与已批准的发布候选一致。与验收过的 P2 对照，`engine.js`、`fixtures.json`、`golden.json` 逐字节相同，变化限于两份契约说明和 Manifest。产品 Playwright 与共享夹具由同一运行时加载该引擎。Engine / Rule Set / Fixture Set 为 `1.1.0` / `3` / `3`，Raw / Strict CLI Envelope Schema 为 `2` / `1`。 [Tight Surface 正式发布](https://github.com/meetrust/tight-surface/releases/tag/v2.8.0) · [迁移记录及六文件哈希](ui-layout-hardening.md) · [来源锁](../tools/surface/lock.json)

主对话已独立复核交验提交 `3340e97d6a48de3e04c0771e839447d0e7c4b67f`。LoopLab PR #2 的迁移承接该提交、原接管 PR #1 与最后的 P2 候选 `9a83bb13cea850f66add944052906e240178508b`。该候选的历史云端 Chromium、WebKit 各通过 621 项真实产品测试，各按项目条件跳过 297 项，并各通过 187 个共享夹具、80 条阈值及 10 条颜色检查。正式同步的交付门禁以 PR #2 新候选提交、PR 合并结果及实际 `main` 提交各自的云端运行结果为准。阶段关闭由主对话确认。 [原接管 PR #1](https://github.com/meetrust/looplab/pull/1) · [交付 PR #2](https://github.com/meetrust/looplab/pull/2) · [历史候选 CI](https://github.com/meetrust/looplab/actions/runs/46779075141) · [main 的 CI](https://github.com/meetrust/looplab/actions/workflows/ci.yml?query=branch%3Amain)

| 交验范围 | `3340e97` 归档结果 |
|---|---|
| 来源和证据完整性 | 529 项包内 SHA-256 匹配，两个 Git Bundle 对象完整。最终与初次集成源码分别有 298 和 297 个文件与 Git 对象一致，六个上游契约文件逐字节一致。离线防漂移 11 项通过。 |
| 共享契约 | Chromium 与 WebKit 各通过 187 个夹具、80 条阈值及 10 条颜色检查，两种适配器的归档结果一致。独立 Chromium 144 复跑通过同一组断言。Firefox 也通过共享契约。 |
| 产品与可访问性 | Chromium 159 和 WebKit 27.2 各 605 通过、297 按条件跳过，零失败、零不稳定用例，包含现有功能和 axe 回归。每个浏览器的 552 个默认和展开组合完整且无重复。1,700 条 Raw 记录与 Playwright JSON 附件对应，2,888 条 Required 声明的参与实例数一致，44,710 对间距重算的最大差异约 0.01px。 |
| SG 定点和业务 | 两个浏览器各完成 108 项定点测量，216 个原目标边界均为 24px，原有卡间 24px、题组 12px 和标题 32px。截图、Note 样式、删除与恢复业务断言随包保留。 |
| 原生 Safari、Firefox 产品及缩放 | 原生 macOS Safari 27.2 在 1440 / 390 CSS px、双主题有 12 项 SG 实测，另在 390px Day 用指针验证 Portal 打开和取消。Firefox 的产品证据限于定点状态及 Portal 的 24 次严格扫描。原生 Chromium 125% / 200% 缩放覆盖双主题下 SG-01/02/03 和 404 导航的 16 项定点验证。 |
| 工程检查 | 固定源码干净安装、Oxlint、Oxfmt、tsc、tsrs、Vitest（Core 98 / Web 197）、生产构建、Python（参考 34 / 练习解答 22）、README 检查均有交验日志。 |

交验包 `looplab-surface-gap-integration-acceptance.zip` 保留运行命令、日志、Raw、覆盖矩阵、初次与最终候选源码和图像。仓库保留第一轮历史证据、原始验收条文及本轮契约决定。 [历史几何、日志和截图](evidence/ui-layout-fix/) · [验收条文](evidence/ui-layout-hardening/acceptance-criteria.md) · [消费方契约决定](evidence/ui-layout-hardening/contract-decisions.md)

### 冷启动深链接稳定性

固定基准 `2047aa934b53819661ca22428935c446087b4e2c` 的 main CI 中，Chromium 621 项通过，WebKit 620 项通过、1 项失败，两端均按项目条件跳过 297 项。失败 Trace 中，移动 WebKit 的普通 `#s-lab` 到达 6893px，编码 `#%73-lab` 在 hydration 后规范化为 `#s-lab` 并停在 3642px。SSR 已包含目标章节，课程视口为 390×844，10 秒结束时目标仍在视口外。 [固定 main CI](https://github.com/meetrust/looplab/actions/runs/46792738061) · [失败 Job](https://github.com/meetrust/looplab/actions/runs/46792738061/job/143159001296) · [Trace 与 Error Context](https://github.com/meetrust/looplab/actions/runs/46792738061/artifacts/15563304116)

固定基准下，原专项用 2 个 worker 重复 40 次全部通过。用 8 个 worker 重复 64 次，62 次通过，桌面编码片段与移动普通片段各失败一次，分别停在 167px 和 5361px。探针记录到浏览器先执行原生滚动，Router 在 hydration 后发起另一轮继承根元素 `smooth` 的定位。旧单帧补偿在任何非零位置退出，即便目标还在视口外。延迟字体请求的对照下，原样式的普通片段 4/8 失败，根滚动临时设为 `auto` 后两个片段合计 16/16 通过。原始 Trace 未记录 WebKit 内部停止动画的具体调用。

最终源码为 `d2c32ff68e2c89915711ade7c36784c35b867744`。新文档中的合法片段在首轮客户端路由渲染期间即时定位，用户提前交互时保留其滚动位置，首轮渲染后恢复课程内平滑滚动。早期滚动守卫按初始路由路径和解码后的目标匹配，覆盖路径、查询和片段同时编码后被规范化的场景。六个契约 Git Blob 与正式来源一致，来源锁为 `released`。 [启动脚本](../apps/web/src/lib/fragment-navigation.ts) · [专项回归](../apps/web/tests/e2e/navigation.spec.ts) · [PR #3 源码差异](https://github.com/meetrust/looplab/pull/3/files)

最终源码用 8 个 worker 复跑原 WebKit 专项 64/64 通过。双浏览器桌面、移动各项目再重复三轮，共 Chromium 30/30、WebKit 30/30 通过，覆盖首次定位、普通及编码片段、未知及畸形片段、用户早期滚动、课程目录跳转及前进返回。两端共享契约各 187/187，80 条阈值与 10 条颜色检查均通过。

合并提交和实际 main 的完整云端运行，以及两浏览器的 E2E 和共享契约结果，随专项 PR 的合并后验证记录归档。阶段关闭由主对话确认。 [PR #3 合并后验证](https://github.com/meetrust/looplab/pull/3#合并后-main-验证) · [main 的 CI](https://github.com/meetrust/looplab/actions/workflows/ci.yml?query=branch%3Amain)

### H-01 至 H-14 复核

| 项目 | 判定 | 研发证据与剩余范围 |
|---|---|---|
| H-01 | 满足 | 定点矩阵、历史 G0、Note 样式及删除和恢复业务断言已验证。 |
| H-02 | 满足 | 真实旧引擎与 P2 的分组对照覆盖状态 class、成员身份和阈值，正式版沿用该引擎。 |
| H-03 | 满足 | 完全、部分、同顶和多表面碰撞及合法并排、嵌套均有夹具、唯一配对与双轴几何。 |
| H-04 | 满足 | 固定高度、控件组、无边框、小尺寸与定位表面有对照夹具和产品候选处置记录。 |
| H-05 | 满足 | G5 反例和 6px 控件正例、真实焦点、缩放与原 Token 守卫已有证据，焦点安全与几何容差分别验证。 |
| H-06 | 满足 | 完全和部分裁剪、滚动与颜色已有共享及 Raw 证据。Day 1–4 窄窗表格的键盘可达性见下节。 |
| H-07 | 满足，同步交付须核对新 CI | 两种适配器执行同源核心，正式标签、六文件指纹、双端 Raw / Golden 与离线变异检查均可追溯。 |
| H-08 | 满足 | 真实历史 LoopLab 17/17、上游 v2.7.0 20/20，ZIP 20 场景的旧结果与 33 个关联 P2 输出均已归档。 |
| H-09 | 满足 | 双浏览器的 23 页 × 6 宽 × 2 主题 × 2 状态矩阵完整，原 70 个动态定义及新增状态均有进入证明。 |
| H-10 | 满足 | 展开记录包含待处理、已处理、剩余与排除项，失效控件反例会阻断。未分类和空结果保留诊断。 |
| H-11 | 满足声明范围 | 声明范围内的横向、背景及定位有夹具，真实 Portal 与文本及操作组有定点验证。任意形状裁剪、未声明的文字边界、Shadow DOM 与 iframe 内部仍属契约限制。 |
| H-12 | 部分满足 | 原交验及深链接专项涵盖双浏览器桌面和移动全量、工程与 axe，另有有限 Firefox 产品、原生 macOS Safari 与 Chromium 真实缩放证据。iOS Safari 真机与物理触屏待核，列为 PHASE 02-C 公网发布前的必要门禁。 |
| H-13 | 满足现有证据范围 | 原件指纹、Bundle、哈希、命令、结果、ADR 和图像保留。深链接失败 Trace、固定源码、重复运行及实际 main CI 通过本节和 PR 可追溯。Claude 私有工作区原始日志未取得。上游 Skill 源状态与 GitHub Release 可追溯。 |
| H-14 | 满足工程交付范围 | 正式来源、基础 Token 和原 SG 布局均有差异核对及回归证据，现有 N/A 附理由及实际覆盖。原八项定义逐项记录如下。 |

### 原八项完成定义

| 项目 | 当前证据判定 |
|---|---|
| 1．三处边界为 24px ± 1px | 归档双浏览器各 108 项达到 24px。 |
| 2．卡间 24px、题组 12px，热力格及记录管理行为保持 | 归档定点断言和记录管理业务回归通过。 |
| 3．标题与 Note 外观、75ch 和语义保持 | 标题 32px，Note 样式、内容与语义有前后 computed style、截图和定点证据。 |
| 4．三处缺陷均有跨包装层的几何 Red/Green | 第一轮前后各 108 项测量及实际历史页面重放均可查。 |
| 5．全站、动态、主题、响应式、键盘、触屏、无障碍与跨浏览器验证 | 部分满足。双浏览器全量、真实桌面浏览器定点及触屏仿真有归档。iOS Safari 真机与物理触屏为 PHASE 02-C 公网发布前必要门禁。 |
| 6．构建、质量和测试通过，受阻项如实记录 | 交验提交的工程与全量回归有退出码。正式同步须核验新候选 SHA、PR 合并结果及实际 main SHA 的云端门禁。 |
| 7．上游改进可追踪，实施符合授权，基础 Token 保留 | 历史 v2.7.0、固定 P2 与 v2.8.0 正式来源均可追溯。正式同步采用与 P2 相同的检测核心和 Golden。 |
| 8．修复提交、日志、几何和前后截图可供独立复核 | 原修复与交验包均保留，收尾提交与专项验证记录在本轮交付中。 |

### 窄窗键盘和剩余验收条件

- 交验包 `evidence/clipping-audit/` 的 320px 记录覆盖 Day 1–4、Night / Day。Chromium 八个状态均由 ArrowRight 横滚。WebKit 历史脚本以 `focus()` 设焦，八个状态均记录焦点在表格容器，两个状态观测到单次 ArrowRight 横滚，其余六个以横向滚轮移动后验证内容。归档中的设焦结果证明容器收到焦点，真实 Tab 路径和完整键盘滚动由本轮专项验证。
- Chromium 145 和 WebKit 27.2 的 320px 键盘专项各通过 16 项、完成 20 次表格遍历，覆盖 Day 1–4、Night / Day、桌面与移动仿真。真实 Tab 能进入和离开四张形状表及 Day 2 内嵌 Softmax 表，连续 ArrowRight / ArrowLeft 能显示全部横向内容，页面本身保持横向位置。WebKit 的方向键事件送达已聚焦的容器且未被取消，首个短按有时无位移，后续按键可推进。专项未发现实际键盘访问障碍。将形状表的 `tabIndex` 临时改为 `-1` 的隔离构建，在两端均触发预期的 Day 1 焦点失败。 [键盘专项回归](../apps/web/tests/e2e/lesson-table-keyboard.spec.ts)
- iOS Safari 真机与物理触屏均待实测，属于 PHASE 02-C 公网发布前的必要门禁。现有移动项目的点按来自仿真。Firefox 产品证据和浏览器缩放证据限于上述实测范围。
- 在 Ubuntu WebKit 上观察到单个固定定位共享夹具的 Golden 间距为 −43.6px，期望 −43.3px。已知差异限于该环境的这条精确几何比对。CI 在 Ubuntu 运行 Chromium，在 macOS 27 的 `xcode-27` 环境运行 WebKit，均执行原始 Golden 的精确比对、共享契约和真实产品 E2E。 [CI 工作流](../.github/workflows/ci.yml) · [Ubuntu WebKit 历史失败作业](https://github.com/meetrust/looplab/actions/runs/46778438850/job/143109952082)

### 正式上游版本同步

同步使用经审查的正式标签所指完整 Git 提交。工具验证包版本、Manifest、各文件 SHA-256、Git Blob ID、夹具标识和运行时 API，再写入六个契约文件与消费锁。迁移记录保留旧候选、六文件对照及复跑命令。 [正式同步记录](ui-layout-hardening.md) · [来源定义](../tools/surface-source.mjs) · [同步工具](../tools/surface-engine.mjs) · [ADR 0006](decisions/0006-surface-spacing-ownership.md)

## 已完成并验证的历史功能（截至 2026-11-30）

| 范围 | 内容 | 验证 |
|---|---|---|
| 课程 | 预备模块 + Day 1–7，每课七个阶段、推导 / 实现任务（逐级提示 + 折叠答案）、题卡、形状表、常见误区、完成标准、练习文件、参考来源 | 22 个路由 SSR 返回 200；课程代码由 `python/` 源文件按区段导入，构建时校验 |
| 题库与题卡（2026-11-29，测验改版第 1、2 阶段；2026-11-30 补题） | 共 70 题：每课至少 8 题（L1 ×2、L2 ×3、L3 ×2、L4 ×1），Day 1、6、7 与预备模块各多一道 L3 共 9 题（Day 4、5 同样）；8 种题型：单选 20、数值 17、预测–实验–解释 8（每课一道，内嵌广播对齐、梯度累加、Softmax 温度、因果修改、MoE 负载均衡、Loop 门控、共享核心用到的专家、种子数与标准误八个实验，实验数值都由引擎现算）、形状 7、排序 7、找错 5、估算 4、分步推导 2；另有首页诊断 12 题；71 条误区目录；答案可能为负的输入框与估算框用文字键盘（手机数字小键盘没有负号和 e），按题目整体设置；作答 → 选信心 → 核对 → 误区卡与回课链接；提示扣分（100 / 70 / 40 / 0）；只有第一次作答计分；部分得分（估算半分、分步按步、预测与解释各半）；对错 × 信心四象限与 1 / 3 / 7 天复习；键盘 1–9 / Enter / H / V；见 `decisions/0005` | Vitest：评分函数、题库结构与难度配比、28 道可换数字的题与 8 道预测–实验–解释题各 200 个种子按独立公式复核（实验的目标状态也用引擎复算）、会出现负数的输入框都标了 signed 且不随变式变化、复习间隔；e2e：信心必选、提示扣分、再答不计分、换数字、误区卡链接、键盘流程、分步推导逐步核对、预测锁定与实验解锁、八个实验的读数与误区卡（含不能广播的形状、zero_grad 开关、专家数封顶）、输入键盘、排序焦点、估算半分、v1 → v2 迁移；题卡判定后 axe 零违规 |
| 关卡测验（第 2 阶段） | 每课末尾 8 题，按 L1 ×2、L2 ×3、L3 ×2、L4 ×1 从本课题库抽取（某级题多于配比时按关卡种子轮换，题序保持题库顺序），换一组数字、打乱选项，不给提示、每题只答一次、必须选信心；草稿自动保存；交卷后给出总分（满分 18，L1–L4 每题 1 / 2 / 3 / 4 分）、按难度级的得分、暴露的误区与逐题回顾；可再挑战，历次成绩保留；不计时、不锁课程 | Vitest：每课在 200 个种子下都抽到 8 题且配比为 2 / 3 / 2 / 1、同一种子结果不变、题库每题都能被抽到；每课全对 18 分、全空 0 分、按难度级相加一致；e2e：8 个关卡在 1440 / 390 走通、草稿刷新后保留、再挑战换数字；关卡作答与结果 axe 零违规 |
| 复习（第 3 阶段） | `/review`：三格间隔复习（1 / 3 / 7 天，按日历日到期），误区优先；每题换新变式；首页首屏显示“今天要复习 n 题” | Vitest：到期、排序、格子升降、下一个复习日；e2e：首页提醒、复习顺序与新变式、答完后的排期与空状态；axe 零违规 |
| 期末测验与评估页计分（第 3 阶段） | 16 题（每课 L3 + L4），满分 56 折算 30 分；评估页总分 = 期末测验 30 + 自评缩放到 70，标注“自评 + 自动判分 · 非教师验证成绩” | Vitest：选题、全对 56 分、总分公式；e2e：16 题走通，评估页分数与测验结果一致 |
| 掌握度（第 2 阶段） | 首页 FIG.02 掌握度热力格（8 课 × 4 级，最近一次关卡）；课程卡改为浏览 / 关卡 / 自评三条进度；首屏 COURSE 指标改为各课关卡得分；课程目录显示本课关卡得分 | e2e：交卷后热力格与课程卡显示得分；热力格 axe 零违规 |
| 预备诊断（第 3 阶段改为自适应） | 6 个主题 × 2 题共 12 题：先出主题题，答错再追问一道更基础的题；结论分掌握、待追问、细节没吃透、基础没学过，并推荐先读的课程 | Vitest：出题顺序与主题结论；e2e：答错插入追问、两题都错判为基础没学过、答对不追问、刷新后保留、旧记录迁移 |
| 实验室 | Tensor、Gradient、Softmax、Attention、MoE、Loop、Architecture Builder、Ablation Workbench | e2e：参数修改确实改变计算；非法输入（k > E、内维不匹配、d 不整除头数、坏 JSON）给出错误 |
| 数学引擎 | `@looplab/core`：张量、Softmax / CE、注意力、RoPE、RMSNorm、SwiGLU、MoE 路由与分发、Loop 门控、参数与预算、数据契约、判分函数（数值 / 形状 / 顺序 / 数量级） | Vitest 98 项；其中 25 项与 PyTorch float64 fixtures 交叉核对，误差 < 1e−9 |
| 顶部导航（2026-11-30 修正） | 桌面链接行 6px 间距 + 6px 内边距，焦点环四边完整、不压相邻链接；≤1024px 地图版式页面显示菜单按钮（此前因 CSS 顺序从未出现，这些页面在手机上没有主导航），抽屉列出 7 个入口并标出当前页；手机宽度下顶部按钮改为 36px 图标按钮 | e2e：桌面 7 个链接可见、菜单隐藏；手机宽度下 6 个地图版式页面菜单可用、抽屉跳转后收起、无横向溢出 |
| 相邻独立表面间距（2026-11-30，UI 布局专项） | 参考资料、结业答辩、学习记录三处，最后一块卡片 / 图与下一块提醒 / 卡片的边框相接（实测 G = 0），改为由共同的 `.stack.lg` 提供 `sp-5`，不改 Token、不加外边距；新增 surface-gap 几何检测，见 `ui-layout-fix.md` 与 `decisions/0006` | 修复前后各 108 次测量（两套主题 × 9 种视口 × 各状态）：全部 0 → 全部 24px；全站 22 个路由与 404 页 × 6 种宽度 × 两套主题，默认与全部展开都无相接、重叠或过近；70 个动态状态同样通过；检测器 17 个正反例；同一检查已随 Tight Surface v2.7.0 发布 |
| 未知地址 | 404 页面与其他页面同一骨架：导航、跳到正文、唯一 h1、回到总览的链接，并列出 8 课与 8 个实验的入口 | e2e：三种未知地址返回 404，axe 零违规；page_check 0 FAIL |
| 学习记录 | localStorage（v2），浏览进度、能力自评、每题作答与复习队列分开；版本迁移框架（v1 → v2 迁移前先备份）、损坏数据备份后重置、一键清除 | Vitest 迁移测试；e2e：刷新后保留、清除、损坏数据处理、浏览器内 v1 → v2 |
| 独立复现 | 闭卷练习、四个关键模块重建、期末测验、评分规则自评（总分 100 = 期末测验 30 + 自评 70，结业线 85）、自检清单、答辩题 | 页面标注“自评 + 自动判分 · 非教师验证成绩” |
| Python | LoopLM（四类消融架构）、稀疏 MoE、Loop Core、训练 / 评估 / checkpoint / 生成、合成任务、消融运行器、JSON 导出、CLI | pytest 34 项（无警告）：因果性、稀疏 = 全专家参考、Top-1 renorm 无 router 梯度、共享梯度 = 展开拷贝之和、门控 β = 0 / 1、参数计数、round-trip、确定性恢复、Schema |
| 练习 | 8 份模板 + 参考答案 | 参考答案通过 22 项练习测试；模板未实现时测试失败（预期） |
| 真实实验 | 4 架构 × 2 种子 × 300 步，近似同参数量（最大误差 0.276%） | 结果见 `docs/experiments.md`，Workbench 内置 |
| 设计规范 | Tight Surface：token、bundle 组件、shadcn/ui 样式层（2026-11-29 确认不改用 Kumo，见 `decisions/0002`）、Night 默认 + Day 主题、Lucide、原生图表 | Playwright 440 项（1440 / 390；逐课作答复核、检测器正反例与 Token 守卫只在桌面跑，共跳过 34 项）：相邻独立表面间距（surface-gap，2026-11-30）、axe 零违规（两套主题）、排版与文案、控件高度、可见标签、行长、贴边、无横向溢出（与设定的视口宽度比较，移动端仿真不再漏报）、减弱动效、主操作数量、课程侧栏相邻项的间距大于焦点环外伸距离且悬停当前项不丢选中底色（已并入 Tight Surface v2.6.3）、预备诊断 / 关卡 / 复习页的上一题与下一题外观一致、逐课把每张课内题卡作答核对后整页 axe 零违规；320 / 390 / 760 / 1024px 全路由无溢出；README 检查 0 错误 |
| 工程 | pnpm workspace、Oxlint、Oxfmt、tsrs + tsc 7、Vitest、Playwright、Ruff、uv、GitHub Actions | `pnpm check` 通过；`pnpm typecheck:fast` 通过；生产构建与 `vite preview` SSR 正常 |
| 首页（2026-11-29 改版） | 首屏加 FIG.01 参数流（存储参数 / 每 token 执行两种口径，切换时宽度过渡、数字滚动）；四个同高指标卡（图标眉题 + 迷你图，入场从左生长）；课程与实验卡加 Lucide 图标；预备诊断改为逐题（StepFlow）+ 结果侧栏；章节标题改用 88px 描边编号；光晕移到首屏图形附近 | 页面高度 5,430 → 3,117 px（1440 宽）；FIG.01 两种口径之和分别等于 8,396,034 与 7,350,530（Vitest + Playwright）；单字孤行 0 处（全站 21 个路由 × 1440 / 390，2026-11-29 首页改版时） |

## 未完成或有限制的部分

- **Tight Surface `tools/page_check.py`（2026-11-30，v2.6.4）**：22 个路由与 404 页 × Night / Day × 1440 / 390 / 320px 全部 0 FAIL、0 WARN（UI 布局专项修复后复跑同样如此）。它没有纵向表面间距检查，修复前的三个缺陷页面同样是 0 FAIL。Tight Surface v2.7.0（[PR #2](https://github.com/meetrust/tight-surface/pull/2)，已发布）新增 `surface-gap` 检查：LoopLab 修复后 46 次运行 0 FAIL，修复前的三个页面各报 1 个 FAIL。v2.6.3 时课程页的 section-gap WARN 是检查器把主栏旁的吸顶侧栏、以及卡片标题算进了章节间距，v2.6.4 已在检查器里修正（只量同一栏，卡片标题不算章节标题）。
- **视觉回归基线**只在沙箱的 Chromium 与字体下生成（`apps/web/tests/e2e/tight-surface.spec.ts-snapshots/`），默认不运行；在你的机器上需要 `VISUAL=1 pnpm test:e2e -- --update-snapshots` 重新生成。
- **macOS 本地运行（2026-11-29）**：用户机器（macOS arm64、Node 24.4.1）上 `pnpm install` 两次以 SIGABRT 中止（pnpm 10.0.0 与 10.34.9），中止时其余 226 个包已导入，只有 `@fontsource/noto-sans-sc`（压缩包 73.6 MB）一个文件都没写入，因此 `pnpm dev` 报 `vite: command not found`。已换成 4.6 MB 的可变字体包 `@fontsource-variable/noto-sans-sc`（见 `decisions/0001`），pnpm 锁定为 10.34.9 并开启 `verifyDepsBeforeRun: install`。崩溃日志未取得，底层原因未确认。PHASE 02-B 已在 macOS arm64 的交验源码干净目录完成锁定安装。
- **浏览器环境（2026-11-30 历史记录）**：当时网络策略拦截 WebKit 和 Firefox 的 Playwright 下载，产品几何仅在 Chromium 执行。更新的跨浏览器、原生 Safari 和设备验证范围见上文。
- **训练规模**：只完成了 CPU smoke 规模的训练与消融；约 8.4M 的参考配置可以实例化、计数、前向反向，但没有做长时间预训练。吞吐量是共享 CPU 上的墙钟时间，波动大；显存与实测 FLOPs 未测。
- **GLM-5.4 官方博客**只取得标题，没有引用任何细节。
- **进阶选修**（MLA、DSA、双 Bank KV Cache、动态停止、分布式训练）按主提示词未纳入第一版。

- **复习只在本机**：复习队列与成绩都保存在当前浏览器的 localStorage，换设备或清除浏览器数据就会丢失；没有服务端同步，也没有提醒推送。
- **分步推导只有 2 道**：预测–实验–解释题已做到每课一道（8 道）；分步推导仍只有预备模块与 Day 2 各一道。

## 其他历史说明

1. **测验改版**：三个阶段已实现并通过上述回归，预测–实验–解释题每课一道。历史候选项包括分步推导题、配对题型及评估页成绩单导出。
2. **许可证**：代码 MIT、课程文本 CC BY 4.0 是参照你其他仓库的默认选择，可改。
3. **部署**：历史主分支的 GitHub Actions web 与 python 两个任务通过，项目尚未部署到公网。TanStack Start 使用 SSR 输出，GitHub Pages 需要静态预渲染，Node 服务可运行 SSR。 [历史主分支运行](https://github.com/meetrust/looplab/actions/runs/46409029740)
