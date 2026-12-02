# 0006 · 独立表面的间距归属与 Surface Gap 检测

- 状态为已采用。2026-11-30 首次落地，PHASE 02-B 更新共享引擎接入方式。[原始布局修复](../ui-layout-fix.md) · [本轮记录](../ui-layout-hardening.md)

## 背景

参考资料、结业答辩和学习记录中的独立表面曾出现边框相接（实测 G = 0）。前一块属于 `.stack` 容器，后一块是容器外的兄弟节点。`gap` 只作用于直接子项，两个盒子又都没有外边距，因此边界没有布局所有者。

## 决定

1. 相邻表面的布局容器负责间距。独立表面竖向使用 `sp-5`，内容重复项和同一表面内部采用共享契约的 `sp-2` 下限。结业答辩题组继续使用 `sp-3`，外层 `.stack.lg` 保持题组至提醒 `sp-5`。各章节首块表面继续受 32px 定点检查保护。
2. 基础间距 Token 值保持 4 / 8 / 12 / 16 / 24 / 32 / 48 / 64 / 96px。焦点环外伸来自 2px 轮廓和 3px 偏移；控件列表净距须严格超过 5px。边框盒几何检查与真实键盘焦点验证分别执行。
3. LoopLab 固定 Tight Surface 正式标签 `v2.8.0` 解析的提交 `498c6c44cbc69cda352ee11309e080d9dff8d898`。引擎、夹具和 Golden 与已验收 P2 `46c13b42af98112a97bf7713cae24600879336fd` 逐字节一致。`tools/surface-runtime.mjs` 为共享夹具和产品 Playwright 测试加载同一个引擎。`surface-gap.ts` 传入实际根、Required 选择器并逐域执行严格门禁。Raw schema 2 保留 DOM 实例、Rect、裁剪来源、控件配对和 Attached 接缝。历史 TypeScript 检测器可从 Git 历史重放 Red。
4. 版本来源、发布状态、SHA-256 和 Blob ID 由 `tools/surface-source.mjs` 与 `tools/surface/lock.json` 固定。`pnpm check:surface` 离线校验全部契约文件并执行防漂移负例。更新须指定经审查的提交和含该对象的本地仓库，详见研发记录。共享契约精确比较固定 Golden，CI 使用 Ubuntu Chromium 和 macOS 27 WebKit。
5. 语义声明属于真实组件和布局所有者。重复组限于同一父级下的真实重复项；Attached 只接受上游实测接缝证据；Portal 对话框保留独立作用域。已说明理由且存在实际覆盖的 N/A 保留 N/A，`review`、`blocked` 及 fallback 都使严格门禁失败。

## 检测边界

引擎以可见边框盒验证已声明及可推断表面间的碰撞、相邻间距和控件列表焦点距离。文字之间的布局需要明确声明或独立定点测试。键盘和视觉测试覆盖引擎无法判断的焦点轮廓裁剪。Shadow DOM、iframe 内部、任意形状裁剪及全部业务数据组合超出单次扫描的范围。产品证据按实际浏览器、主题、宽度、状态和作用域保存。
