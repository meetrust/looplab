import { type ReactNode, useMemo } from "react";
import { CopyButton } from "./primitives";
import { ScrollRegion } from "./scroll-region";

const KW = new Set(
  "False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case".split(
    " ",
  ),
);

/** 轻量 Python 高亮：注释、字符串、数字、关键字、装饰器、函数 / 类名。只输出 span，不执行任何代码。 */
export function highlightPython(src: string): ReactNode[] {
  const re =
    /(#[^\n]*)|("""[\s\S]*?"""|'''[\s\S]*?'''|[rbfu]{0,2}"(?:\\.|[^"\\\n])*"|[rbfu]{0,2}'(?:\\.|[^'\\\n])*')|(@[A-Za-z_][\w.]*)|\b(\d+(?:\.\d+)?(?:e[-+]?\d+)?)\b|\b([A-Za-z_]\w*)\b/g;
  const out: ReactNode[] = [];
  let last = 0;
  let prev = "";
  let k = 0;
  for (const m of src.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) out.push(src.slice(last, i));
    const t = m[0];
    if (m[1])
      out.push(
        <span key={k++} className="c">
          {t}
        </span>,
      );
    else if (m[2])
      out.push(
        <span key={k++} className="s">
          {t}
        </span>,
      );
    else if (m[3])
      out.push(
        <span key={k++} className="d">
          {t}
        </span>,
      );
    else if (m[4])
      out.push(
        <span key={k++} className="n">
          {t}
        </span>,
      );
    else if (m[5]) {
      if (KW.has(t))
        out.push(
          <span key={k++} className="k">
            {t}
          </span>,
        );
      else if (prev === "def" || prev === "class")
        out.push(
          <span key={k++} className="f">
            {t}
          </span>,
        );
      else out.push(t);
      prev = t;
      last = i + t.length;
      continue;
    }
    prev = "";
    last = i + t.length;
  }
  if (last < src.length) out.push(src.slice(last));
  return out;
}

export function CodeBlock({
  code,
  lang = "python",
  title,
  path,
  c,
}: {
  code: string;
  lang?: "python" | "bash" | "text" | "json";
  title?: string;
  path?: string;
  c?: string;
}) {
  const body = useMemo(() => (lang === "python" ? highlightPython(code) : code), [code, lang]);
  const label = title ?? (lang === "bash" ? "终端" : lang);
  return (
    <div className="term" data-ts-surface="code" style={c ? ({ "--c": `var(--${c})` } as React.CSSProperties) : undefined}>
      <div className="term-bar">
        <span className="lbl">{label}</span>
        <span className="bar-tools">
          {path && <span className="term-path">{path}</span>}
          <CopyButton text={code} label="复制代码" />
        </span>
      </div>
      <ScrollRegion label={`代码：${path ?? label}`}>
        <pre>
          <code style={{ all: "unset" }}>{body}</code>
        </pre>
      </ScrollRegion>
    </div>
  );
}
