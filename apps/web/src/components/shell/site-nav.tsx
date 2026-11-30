import { Link, useRouterState } from "@tanstack/react-router";
import { Menu, X } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { NAV } from "./nav-items";
import { ThemeToggle } from "./theme-toggle";

export function Brand() {
  return (
    <Link to="/" className="brand" aria-label="LoopLab 学习总览">
      <span className="brand-mark">LOOPLAB</span>
      <span className="brand-name">交互式 LLM 工程实验室</span>
    </Link>
  );
}

function isActive(path: string, item: (typeof NAV)[number]) {
  if ("match" in item) return path.startsWith(item.match);
  return item.to === "/" ? path === "/" : path.startsWith(item.to);
}

/** 地图版式：60px 吸顶玻璃导航；≤1024px 收起为菜单。 */
export function SiteNav() {
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [path]);
  return (
    <header className="nav">
      <div className="nav-in">
        <Brand />
        <nav aria-label="主导航" style={{ marginLeft: "auto", minWidth: 0 }}>
          <ol>
            {NAV.map((it) => (
              <li key={it.label}>
                <Link
                  to={it.to}
                  params={"params" in it ? it.params : undefined}
                  className={isActive(path, it) ? "active" : undefined}
                  aria-current={isActive(path, it) ? "page" : undefined}
                >
                  <span className="n">{it.n}</span>
                  {it.label}
                </Link>
              </li>
            ))}
          </ol>
        </nav>
        <div className="nav-tools">
          <ThemeToggle />
          <Button className="nav-menu" aria-expanded={open} aria-controls="nav-drawer" onClick={() => setOpen((o) => !o)}>
            {open ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
            <span className="btn-label">{open ? "关闭菜单" : "打开菜单"}</span>
          </Button>
        </div>
      </div>
      <nav id="nav-drawer" className="nav-drawer" data-open={open} aria-label="主导航（菜单）" hidden={!open}>
        <ol>
          {NAV.map((it) => (
            <li key={it.label}>
              <Link
                to={it.to}
                params={"params" in it ? it.params : undefined}
                className={isActive(path, it) ? "active" : undefined}
                aria-current={isActive(path, it) ? "page" : undefined}
              >
                <span className="n num">{it.n}</span>
                {it.label}
              </Link>
            </li>
          ))}
        </ol>
      </nav>
    </header>
  );
}
