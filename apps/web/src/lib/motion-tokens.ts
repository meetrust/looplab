/** 动效参数取自 CSS token（--dur / --ease），脚本里不写死时长与缓动（Tight Surface 动效规则 7）。 */
import { useEffect, useState } from "react";

export interface MotionTokens {
  duration: number;
  ease: [number, number, number, number];
}

const FALLBACK: MotionTokens = { duration: 0.28, ease: [0.2, 0.7, 0.2, 1] };

export function readMotionTokens(): MotionTokens {
  if (typeof window === "undefined") return FALLBACK;
  const cs = getComputedStyle(document.documentElement);
  const dur = cs.getPropertyValue("--dur").trim();
  const ease = cs.getPropertyValue("--ease").trim();
  const seconds = dur.endsWith("ms") ? Number.parseFloat(dur) / 1000 : Number.parseFloat(dur);
  const m = /cubic-bezier\(([^)]+)\)/.exec(ease);
  const pts = m ? m[1]!.split(",").map((s) => Number.parseFloat(s)) : [];
  return {
    duration: Number.isFinite(seconds) ? seconds : FALLBACK.duration,
    ease: pts.length === 4 && pts.every(Number.isFinite) ? (pts as MotionTokens["ease"]) : FALLBACK.ease,
  };
}

export function useMotionTokens(): MotionTokens {
  const [t, setT] = useState(FALLBACK);
  useEffect(() => setT(readMotionTokens()), []);
  return t;
}
