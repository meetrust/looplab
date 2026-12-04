import { type ReactNode, useEffect, useRef, useState } from "react";

/**
 * 横向可能溢出的容器（表格、代码、公式、宽图）。
 * 溢出时才加 tabindex="0" + role="region" + 唯一 aria-label，使键盘可以滚动；不溢出时保持普通 div。
 */
export function ScrollRegion({ children, label, className }: { children: ReactNode; label: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setOverflow(el.scrollWidth > el.clientWidth + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, []);
  return (
    <div
      ref={ref}
      className={className}
      onFocus={(event) => {
        const node = event.currentTarget;
        if (event.target !== node || !node.matches(":focus-visible")) return;
        const { top, bottom } = node.getBoundingClientRect();
        // WebKit 有时聚焦到裁剪区后没有滚动页面。只在整个区域仍在视口外时补一次原位滚动。
        if (bottom <= 0 || top >= window.innerHeight) node.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }}
      {...(overflow ? { tabIndex: 0, role: "region", "aria-label": label } : {})}
    >
      {children}
    </div>
  );
}
