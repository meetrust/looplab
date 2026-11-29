import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import { LucideProvider } from "lucide-react";
import { MotionConfig } from "motion/react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/ts/primitives";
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

function NotFound() {
  return (
    <main id="main" className="page">
      <EmptyState title="这个地址没有对应的页面。" action="从学习总览重新进入课程或实验室。" />
      <p className="blk-p">
        <Link to="/">返回学习总览</Link>
      </p>
    </main>
  );
}

function RootDocument({ children }: { children: ReactNode }) {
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
