import type { ReactNode } from "react";
import { BackToTop } from "@/components/ts/primitives";
import { Footer } from "./footer";
import { SiteNav } from "./site-nav";

/** 地图版式页面骨架：吸顶导航 + 1160px 内容区 + 页脚。bg="home" 时两处光晕移到首屏图形附近并略加强。 */
export function Atlas({ children, bg = "dot" }: { children: ReactNode; bg?: "dot" | "home" }) {
  return (
    <div className={`app-bg ts-dot-bg${bg === "home" ? " home-bg" : ""}`} style={{ display: "flex", flexDirection: "column" }}>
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
