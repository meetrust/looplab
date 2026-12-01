/** Tight Surface 原生内容组件（React 写法，类名与 bundle.css 一致）。 */
import { ArrowUp, ArrowUpRight, Check, CircleAlert, Info, type LucideIcon, TriangleAlert, X } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from "react";

export type DataColor = "l0" | "l1" | "l2" | "l3" | "l4" | "l5" | "l6" | "l7";
export const colorVar = (c: DataColor | undefined): CSSProperties | undefined =>
  c ? ({ "--c": `var(--${c})` } as CSSProperties) : undefined;

/** 编号横条式章节标题（.sh）：同一页只用这一种写法。 */
export function SectionHead({
  idx,
  title,
  sub,
  meta,
  id,
  level = 2,
  variant = "bar",
}: {
  idx: string;
  title: string;
  sub?: ReactNode;
  meta?: string;
  id?: string;
  level?: 2 | 3;
  /** big：首页用的 .sec-head（88px 描边编号 + 英文眉题）；默认 .sh 横条 */
  variant?: "bar" | "big";
}) {
  const H = level === 2 ? "h2" : "h3";
  if (variant === "big") {
    return (
      <div className="sec-head">
        <span className="sec-no" aria-hidden="true">
          {idx}
        </span>
        <div>
          {meta && <p className="eyebrow">{meta}</p>}
          <H id={id}>{title}</H>
          {sub && <p className="sub">{sub}</p>}
        </div>
      </div>
    );
  }
  return (
    <div className="sh">
      <span className="sh-idx" aria-hidden="true">
        {idx}
      </span>
      <div className="sh-title">
        <H id={id}>{title}</H>
        {sub && <p className="sub">{sub}</p>}
      </div>
      {meta && <span className="sh-meta">{meta}</span>}
    </div>
  );
}

/** 32px 主题图标块：12% 底色 + 45% 边框 + 16px Lucide 图标，颜色跟随对象（--c）。纯装饰，读屏跳过。 */
export function IconTile({ icon: Icon, c }: { icon: LucideIcon; c?: DataColor }) {
  return (
    <span className="ico-tile" style={colorVar(c)} aria-hidden="true">
      <Icon className="i" />
    </span>
  );
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <p className="eyebrow">{children}</p>;
}

/** 图表外框：FIG.0n · 标题 + 读图提示。 */
export function Figure({
  fig,
  title,
  hint,
  children,
  foot,
  className,
  labelledBy,
}: {
  fig: string;
  title: string;
  hint?: string;
  children: ReactNode;
  foot?: ReactNode;
  className?: string;
  labelledBy?: string;
}) {
  return (
    <figure className={`fig ${className ?? ""}`} aria-labelledby={labelledBy} data-ts-surface="figure">
      <figcaption>
        <b id={labelledBy}>
          {fig} · {title}
        </b>
        {hint && <span>{hint}</span>}
      </figcaption>
      <div className="fig-body">{children}</div>
      {foot && <div className="fig-foot">{foot}</div>}
    </figure>
  );
}

export function FigKey({ items }: { items: { name: string; c: DataColor; value?: string }[] }) {
  return (
    <ul className="fig-key">
      {items.map((it) => (
        <li key={it.name} style={colorVar(it.c)}>
          <i aria-hidden="true" />
          <span>{it.name}</span>
          {it.value !== undefined && <b>{it.value}</b>}
        </li>
      ))}
    </ul>
  );
}

export function Chip({ c = "l0", kind = "tk", children }: { c?: DataColor; kind?: "tk" | "lvl" | "rel" | "k-chip"; children: ReactNode }) {
  return (
    <span className={kind} style={colorVar(c)}>
      {children}
    </span>
  );
}

/** 状态胶囊：总带图标或文字，不只靠颜色。 */
export function StatusChip({ tone, children }: { tone: "ok" | "bad" | "v" | "no"; children: ReactNode }) {
  const Icon = tone === "ok" ? Check : tone === "bad" ? X : null;
  return (
    <span className={`st ${tone}`}>
      {Icon && <Icon className="i" aria-hidden="true" />}
      {children}
    </span>
  );
}

export function Stat({ value, label }: { value: ReactNode; label: string }) {
  return (
    <div className="stat" data-ts-surface="stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function Note({ tone = "info", title, children }: { tone?: "info" | "warn" | "bad" | "good"; title: string; children: ReactNode }) {
  const Icon = tone === "warn" ? TriangleAlert : tone === "bad" ? CircleAlert : tone === "good" ? Check : Info;
  return (
    <div className={`note ${tone === "info" ? "" : tone}`} role={tone === "bad" ? "alert" : undefined} data-ts-surface="note">
      <span className="note-head">
        <Icon className="i" aria-hidden="true" />
        <b className="t">{title}</b>
      </span>
      <div>{children}</div>
    </div>
  );
}

export function EmptyState({ title, action }: { title: string; action: string }) {
  return (
    <div className="empty" role="status">
      <p>{title}</p>
      <p>{action}</p>
    </div>
  );
}

/** 外部资源链接（.btn 48px 两行标签）。 */
export function ResourceLink({
  href,
  title,
  sub,
  icon,
  off,
}: {
  href?: string;
  title: string;
  sub?: string;
  icon?: ReactNode;
  off?: boolean;
}) {
  if (off || !href) {
    return (
      <span className="btn off" aria-disabled="true">
        {icon && <span className="ic">{icon}</span>}
        <span className="lbl">
          {title}
          {sub && <small>{sub}</small>}
        </span>
      </span>
    );
  }
  const ext = /^https?:/.test(href);
  return (
    <a className="btn" href={href} {...(ext ? { target: "_blank", rel: "noopener" } : {})}>
      {icon && <span className="ic">{icon}</span>}
      <span className="lbl">
        {title}
        {sub && <small>{sub}</small>}
      </span>
      {ext && (
        <span className="ext">
          <ArrowUpRight className="i" aria-hidden="true" />
        </span>
      )}
    </a>
  );
}

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const ok = document.execCommand("copy");
      ta.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

/** 28px 复制按钮：先用 Clipboard API，失败再退回 execCommand，两者都失败才显示“复制失败”。 */
export function CopyButton({ text, label = "复制" }: { text: string; label?: string }) {
  const [state, setState] = useState<"idle" | "ok" | "fail">("idle");
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <button
      type="button"
      className={`copy ${state === "ok" ? "ok" : ""}`}
      onClick={async () => {
        setState((await copyText(text)) ? "ok" : "fail");
        clearTimeout(timer.current);
        timer.current = setTimeout(() => setState("idle"), 1600);
      }}
    >
      {state === "ok" ? "已复制" : state === "fail" ? "复制失败" : label}
    </button>
  );
}

export function BackToTop() {
  const [show, setShow] = useState(false);
  useEffect(() => {
    const on = () => setShow(window.scrollY > 900);
    on();
    window.addEventListener("scroll", on, { passive: true });
    return () => window.removeEventListener("scroll", on);
  }, []);
  if (!show) return null;
  return (
    <button
      type="button"
      className="totop fixed"
      aria-label="回到顶部"
      onClick={() => window.scrollTo({ top: 0, behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" })}
    >
      <ArrowUp className="i" aria-hidden="true" />
    </button>
  );
}
