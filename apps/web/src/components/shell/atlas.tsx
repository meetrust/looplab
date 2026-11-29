import type { ReactNode } from "react";
import { BackToTop } from "@/components/ts/primitives";
import { Footer } from "./footer";
import { SiteNav } from "./site-nav";

/** 地图版式页面骨架：吸顶导航 + 1160px 内容区 + 页脚。 */
export function Atlas({ children }: { children: ReactNode }) {
  return (
    <div className="app-bg ts-dot-bg" style={{ display: "flex", flexDirection: "column" }}>
      <a className="skip" href="#main">
        跳到正文
      </a>
      <SiteNav />
      <main id="main" className="page">
        {children}
      </main>
      <Footer />
      <BackToTop />
    </div>
  );
}
