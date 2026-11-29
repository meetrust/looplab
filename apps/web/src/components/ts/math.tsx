import katex from "katex";
import { useMemo } from "react";
import { CopyButton } from "./primitives";
import { ScrollRegion } from "./scroll-region";

function render(tex: string, display: boolean): string {
  return katex.renderToString(tex, { displayMode: display, throwOnError: false, strict: "ignore", output: "htmlAndMathml" });
}

/** 行内公式；KaTeX 同时输出 MathML，读屏读到的是公式本身。 */
export function TeX({ tex }: { tex: string }) {
  const html = useMemo(() => render(tex, false), [tex]);
  return <span className="inline-math" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** 独立公式：自身容器内横向滚动，附 LaTeX 源码复制按钮。 */
export function MathBlock({ tex, label }: { tex: string; label?: string }) {
  const html = useMemo(() => render(tex, true), [tex]);
  return (
    <div className="math">
      {label && <span className="math-label">{label}</span>}
      <ScrollRegion className="math-body" label={`公式${label ? ` ${label}` : ""}`}>
        <div dangerouslySetInnerHTML={{ __html: html }} />
      </ScrollRegion>
      <CopyButton text={tex} label="复制 LaTeX" />
    </div>
  );
}
