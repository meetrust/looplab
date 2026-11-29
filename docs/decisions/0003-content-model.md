# 0003 · 课程内容模型与代码单一来源

- 状态：采纳（2026-11-29）

## 决定

1. 课程内容写成 `apps/web/src/content/lessons/*.ts` 中的结构化数据（段落、公式、代码、形状表、实验、推导 / 实现任务、预测题；2026-11-29 起预测题改为题库引用 `item`，见 0005），由 `components/lesson` 渲染。行内只支持受控标记：`代码`、$公式$、**加粗**、[链接](url)。内容文件不含 JSX、不含 HTML，展示与内容分离，答案与题面分离（答案在 `drill.answer`，默认折叠）。
2. 课程页里的 PyTorch 代码不复制粘贴，而是通过 Vite `import.meta.glob(..., { query: "?raw" })` 直接读取 `python/src/looplab/*.py` 与 `python/tests/*.py`，按 `# region <name>` / `# endregion` 截取。找不到区段时构建失败，保证“展示的代码就是被测试的代码”。
3. 练习模板（`python/exercises/`）与参考答案（`python/solutions/`）分开；课程页只给出运行命令，不自动展开答案。练习测试默认针对模板运行，`LOOPLAB_TARGET=solutions` 用同一组测试检查答案。

## 不采用 MDX 的原因

MDX 会把任意 JSX 引入内容文件，难以做到“内容只写数据”，也增加一套编译链。当前的块类型足以覆盖统一教学节奏，新增块类型时在 `content/types.ts` 加一个分支即可。
