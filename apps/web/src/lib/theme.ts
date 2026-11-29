/** 主题：Night 默认；首次访问按 prefers-color-scheme，之后按用户选择。只改 data-theme，不改任何尺寸。 */
import { useEffect, useState } from "react";

export const THEME_KEY = "looplab:theme";
export type Theme = "night" | "day";

/** 在 <head> 里同步执行，避免首屏闪烁。 */
export const THEME_BOOT = `(function(){try{var t=localStorage.getItem("${THEME_KEY}");if(t!=="day"&&t!=="night"){t=matchMedia("(prefers-color-scheme: light)").matches?"day":"night"}if(t==="day")document.documentElement.setAttribute("data-theme","day")}catch(e){}})();`;

export function useTheme(): [Theme, (t: Theme) => void] {
  const [theme, setTheme] = useState<Theme>("night");
  useEffect(() => {
    setTheme(document.documentElement.getAttribute("data-theme") === "day" ? "day" : "night");
  }, []);
  const apply = (t: Theme) => {
    if (t === "day") document.documentElement.setAttribute("data-theme", "day");
    else document.documentElement.removeAttribute("data-theme");
    try {
      localStorage.setItem(THEME_KEY, t);
    } catch {
      // 忽略
    }
    setTheme(t);
  };
  return [theme, apply];
}
