# components/ui

shadcn/ui Base UI 版本的组件，结构取自 shadcn-ui/ui 注册表 `apps/v4/registry/bases/base/ui`（提交 `0e5b2e6`，2026-11-25）。
注册表组件只输出 `cn-*` 语义类名，具体外观由所选 style 决定；本项目不使用 shadcn 自带的 nova / vega 等 style，
而是用 `src/styles/shadcn-tight-surface.css` 把同一批 `cn-*` 类映射到 Tight Surface token 与尺寸规则
（控件 36px、紧凑 26px、琥珀焦点环、无投影、浮层 `pop`）。取舍见 `docs/decisions/0002-shadcn-base-ui-tight-surface.md`。
