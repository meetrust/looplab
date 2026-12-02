import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import { LucideProvider } from "lucide-react";
import { MotionConfig } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { Atlas } from "@/components/shell/atlas";
import { Eyebrow } from "@/components/ts/primitives";
import { LABS } from "@/content/labs";
import { LESSONS } from "@/content/lessons";
import { TooltipProvider } from "@/components/ui/tooltip";
import { THEME_BOOT } from "@/lib/theme";
import appCss from "../styles/app.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "LoopLab · 交互式 LLM 工程实验室" },
      {
        name: "description",
        content: "从张量与梯度出发，七天推导、实现并训练一个 Decoder-only MoE + Loop Transformer 的交互式教材与实验室。",
      },
      { name: "color-scheme", content: "dark light" },
    ],
    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
    scripts: [{ children: THEME_BOOT }],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
  shellComponent: RootDocument,
});

function RootComponent() {
  return <Outlet />;
}

/** 未知地址：用与其他页面相同的骨架（导航、跳到正文、页脚），并给出唯一的 h1 与回到总览的链接 */
function NotFound() {
  return (
    <Atlas>
      <section className="page-head">
        <Eyebrow>NOT FOUND · 404</Eyebrow>
        <h1>这个地址没有对应的页面</h1>
        <p className="lede">可能是链接写错了，或者课程、实验的编号变了。从学习总览重新进入课程或实验室。</p>
      </section>
      <p className="blk-p">
        <Link to="/">返回学习总览</Link>
      </p>
      <div className="nf-grid" data-ts-gap="sp-5">
        <section className="card" aria-labelledby="nf-lessons">
          <h2 className="card-title" id="nf-lessons">
            课程
          </h2>
          <ol className="nf-links" data-ts-role="control-list">
            {LESSONS.map((l) => (
              <li key={l.id}>
                <Link to="/learn/$lessonId" params={{ lessonId: l.id }} data-ts-role="control">
                  <span className="n">{String(l.day).padStart(2, "0")}</span>
                  {l.short}
                </Link>
              </li>
            ))}
          </ol>
        </section>
        <section className="card" aria-labelledby="nf-labs">
          <h2 className="card-title" id="nf-labs">
            实验室
          </h2>
          <ol className="nf-links" data-ts-role="control-list">
            {LABS.map((l) => (
              <li key={l.id}>
                <Link to="/lab/$experimentId" params={{ experimentId: l.id }} data-ts-role="control">
                  <span className="n">{String(l.no).padStart(2, "0")}</span>
                  {l.title}
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </Atlas>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
  useEffect(() => {
    const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
    if (navigation?.type !== "navigate" || !location.hash) return;

    let id: string;
    try {
      id = decodeURIComponent(location.hash.slice(1));
    } catch {
      return;
    }

    const initialUrl = location.href;
    // WebKit can leave a cold fragment load at the top after router hydration.
    const frame = requestAnimationFrame(() => {
      if (location.href !== initialUrl || scrollY !== 0) return;
      const target = document.getElementById(id);
      if (target?.getClientRects().length) target.scrollIntoView({ behavior: "instant" });
    });
    return () => cancelAnimationFrame(frame);
  }, []);

  return (
    <html lang="zh-CN" data-mode="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
      </head>
      <body>
        <LucideProvider className="i">
          <MotionConfig reducedMotion="user">
            <TooltipProvider>{children}</TooltipProvider>
          </MotionConfig>
        </LucideProvider>
        <Scripts />
      </body>
    </html>
  );
}
