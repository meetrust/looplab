/**
 * 受控的行内标记：`代码`、$行内公式$、**加粗**、[文字](链接)。
 * 只生成 React 节点，不解析 HTML，课程内容因此无法注入任意标记。
 */
import { Fragment, type ReactNode } from "react";
import { TeX } from "./math";

const TOKEN = /(`[^`]+`)|(\$[^$]+\$)|(\*\*[^*]+\*\*)|(\[[^\]]+\]\([^)\s]+\))/g;

export function Inline({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const m of text.matchAll(TOKEN)) {
    const i = m.index ?? 0;
    if (i > last) out.push(text.slice(last, i));
    const t = m[0];
    if (m[1]) out.push(<code key={key++}>{t.slice(1, -1)}</code>);
    else if (m[2]) {
      // 公式后紧跟的全角标点与公式绑在一起，避免标点出现在行首
      const tail = /^[，。、；：！？）」”》]+/.exec(text.slice(i + t.length))?.[0] ?? "";
      // U+2060 WORD JOINER：禁止在公式与后面的标点之间断行，又不阻止公式自身换行
      out.push(<TeX key={key++} tex={t.slice(1, -1)} />);
      if (tail) out.push(`\u2060${tail}`);
      last = i + t.length + tail.length;
      continue;
    } else if (m[3]) out.push(<b key={key++}>{t.slice(2, -2)}</b>);
    else if (m[4]) {
      const [, label, href] = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(t) ?? [];
      const ext = /^https?:/.test(href ?? "");
      out.push(
        <a key={key++} href={href} {...(ext ? { target: "_blank", rel: "noopener" } : {})}>
          {label}
        </a>,
      );
    }
    last = i + t.length;
  }
  if (last < text.length) out.push(text.slice(last));
  return <Fragment>{out}</Fragment>;
}

/** 去掉标记后的纯文本（用于 aria-label 与搜索）。 */
export function plain(text: string): string {
  return text
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\$([^$]+)\$/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1");
}

/** 选项等短文本的可访问名称：去掉标记，并把常见 LaTeX 命令换成可读符号。 */
export function speakable(text: string): string {
  return plain(text)
    .replace(/\\(?:;|,|!|quad)/g, " ")
    .replace(/\\cdot/g, "·")
    .replace(/\\times/g, "×")
    .replace(/\\mid/g, "|")
    .replace(/\\sqrt/g, "√")
    .replace(/\\[a-zA-Z]+/g, "")
    .replace(/[{}]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}
