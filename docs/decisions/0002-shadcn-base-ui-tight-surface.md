# 0002 · 组件系统：shadcn/ui（Base UI）+ Tight Surface 样式层

- 状态：已确认（2026-11-29，用户决定本项目维持现有设计，不改用 Kumo）

## 背景

两份约束在应用控件上不一致：

- Tight Surface 规定 React 应用控件使用 Cloudflare Kumo + 适配层；
- 工程研发主提示词要求 “Tailwind CSS v4 + shadcn/ui（Base UI 版本）；不得擅自切换到另一套组件系统”。

## 决定

按主提示词使用 shadcn/ui 的 Base UI 版本，并完全按 Tight Surface 的视觉与尺寸规则重写它的样式层。两者底层都是 Base UI，交互语义与无障碍行为相同。

- 组件结构取自 shadcn-ui/ui 注册表 `apps/v4/registry/bases/base/ui`（提交 `0e5b2e6`，2026-11-25）。新版注册表的组件只输出 `cn-*` 语义类名，外观由所选 style 决定；本项目不用 nova / vega 等 style，而是写了 `apps/web/src/styles/shadcn-tight-surface.css`。
- 规则与 Tight Surface 的 Kumo 适配层一致：控件 36px、表格与工具栏内紧凑 26px；焦点 2px `amber` 外偏移 3px；主操作为琥珀淡底（不用琥珀实底按钮）；选中态为琥珀实底 + `on-amber`；浮层 `pop` 底 + `rule-2` 描边、无投影；悬停只在精确指针下生效；`forced-colors` 下改用系统色。
- 内容组件（SectionHead、Figure、FigKey、CodeBlock、DataTable、StatTile、Callout、EmptyState、BackToTop、BarList）直接使用 Tight Surface 的 `bundle.css`（v2.6.0 artifact 版本，删去字体 `@import`）。
- 图标用 `lucide-react@1.71.0`，根节点 `LucideProvider className="i"`。

## 代价

- Kumo 适配层自带的 `probe.py` 对照检查不适用；改为本项目 `tests/e2e/tight-surface.spec.ts` 中的尺寸、标签、文案、行长与减弱动效检查，以及 axe 扫描。
- 如果你更希望回到 Kumo：替换 `src/components/ui/*` 为 Kumo 适配组件即可，样式 token 与内容组件不受影响。
- 2026-11-29 用户确认维持 shadcn/ui（Base UI）+ 本样式层，不迁移到 Kumo；Tight Surface 的其余规则（token、内容组件、动效、图标、QA 清单）照常执行。
