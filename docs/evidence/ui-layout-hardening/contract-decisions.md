# PHASE 02-B · 消费方语义决定

上游规则、阈值、几何容差及 Golden 由历史 P2 `46c13b42af98112a97bf7713cae24600879336fd` 验收，并随字节一致的引擎、夹具和 Golden 进入正式版 `v2.8.0`。LoopLab 记录真实组件及其布局所有者，继续由固定引擎输出判定。 [正式契约](../../../tools/surface/README.md) · [历史 P2 契约](https://github.com/meetrust/tight-surface/blob/46c13b42af98112a97bf7713cae24600879336fd/tools/surface/CANDIDATE.md) · [ADR 0006](../../decisions/0006-surface-spacing-ownership.md)

| 区域 | 依据 | 研发处理 |
| --- | --- | --- |
| 参考资料、答辩题组、学习记录 | 原 SG 几何 24px，答辩题组 12px，SectionHead 32px。缺少组身份时 P2 会按 24px 检查答辩题组。 | 真实 Note、Figure、Card 和 Drill 参与检测，原布局容器声明其现有 gap。 |
| 评分条目、课程代码列、误区卡、工作台指标 | 同源数据映射为同层同类内容。评分合计卡是独立内容。 | 声明各自重复组，保留其现有间距。评分条目组到独立合计卡使用 `sp-5`。 |
| 排序题 | 各行包含真实答案内容，原行距 6px。用于移动答案的同层按钮原距 4px。 | 答案内容和实际控件列表分开参与规则，两个布局所有者使用 `sp-2`。 |
| 404 与 Portal | 404 中链接仅用于导航，背景两张入口卡各自为内容表面。Portal 的取消/确认是实际控件行，弹窗标题、说明和操作组的几何由定点测试补足。 | 404 控件保留原 6px，由 `controlPairs` 验证；Portal 为独立作用域且保留实际按钮配对和焦点证据。 |
| 条件性 Note、ErrorBox | 尺寸可能随宽度、数据和本地化文案变化。 | 声明真实组件类型，状态测试先证明用户可见分支，再要求对应实例参与检测。 |
| 排除与复阅 | `control`、`control-group` 是实际交互点及容器；`chip` 是标签；`table-internal` 是表格内部；`folded`、`hidden` 是本次状态未绘制的节点。`layer`、`partial-border`、`too-small` 等按原结果保留 DOM、Computed Style 和范围证据。 | 在原始文件中逐候选核查。在常见布局中，Figure 和代码区的标题分隔边属于父表面，Slider Thumb 和 Tab Indicator 是内部定位指示。真实 Note、错误和候选面使用明确的内容类型。任何剩余 review 或未分类提示仍是严格失败。 |

N/A 的实际产品示例为单独导航根的键盘检查。存在明确理由，并保留候选、执行规则和配对计数。其他作用域各自按实际 `scopeStatus` 记录。 [正式来源锁](../../../tools/surface/lock.json)
