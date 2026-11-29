/**
 * 课程中的 PyTorch 代码直接取自仓库 python/ 目录（Vite ?raw 导入，构建时内联）。
 * 区段用 `# region <name>` / `# endregion` 标记；找不到区段时抛错，构建即失败，防止代码与文档漂移。
 */
const files = import.meta.glob(
  ["../../../../python/src/looplab/*.py", "../../../../python/exercises/*.py", "../../../../python/tests/*.py"],
  {
    query: "?raw",
    import: "default",
    eager: true,
  },
) as Record<string, string>;

const byPath: Record<string, string> = {};
for (const [k, v] of Object.entries(files)) {
  byPath[k.replace(/^(\.\.\/)+python\//, "python/")] = v;
}

export function pythonFiles(): string[] {
  return Object.keys(byPath).sort();
}

export function pySource(path: string, region?: string): string {
  const src = byPath[path];
  if (src === undefined) throw new Error(`找不到 Python 源文件：${path}`);
  if (!region) return src.trimEnd();
  const lines = src.split("\n");
  const start = lines.findIndex((l) => l.trim() === `# region ${region}`);
  if (start < 0) throw new Error(`${path} 中没有区段 ${region}`);
  const end = lines.findIndex((l, i) => i > start && /^\s*# endregion/.test(l));
  if (end < 0) throw new Error(`${path} 的区段 ${region} 没有 endregion`);
  const body = lines.slice(start + 1, end);
  const indent = Math.min(...body.filter((l) => l.trim()).map((l) => l.match(/^ */)![0].length));
  return body
    .map((l) => l.slice(indent))
    .join("\n")
    .trimEnd();
}
