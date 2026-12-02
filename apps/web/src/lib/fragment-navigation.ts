import type { ParsedLocation } from "@tanstack/react-router";

type ColdFragment = {
  pathname: string;
  id: string;
  input: AbortController;
};

declare global {
  interface Window {
    looplabColdFragment?: ColdFragment;
  }
}

// Keep native and router fragment positioning instant until the first client route render.
export const FRAGMENT_BOOT = `(() => {
  if (!location.hash || performance.getEntriesByType("navigation")[0]?.type !== "navigate") return;
  let id;
  try { id = decodeURIComponent(location.hash.slice(1)); } catch { return; }
  const input = new AbortController();
  window.looplabColdFragment = { pathname: location.pathname, id, input };
  document.documentElement.setAttribute("data-cold-fragment", "");
  const takeControl = (event) => { if (event.isTrusted) input.abort(); };
  for (const event of ["pointerdown", "touchmove", "wheel", "keydown"]) {
    addEventListener(event, takeControl, { capture: true, passive: true, signal: input.signal });
  }
})();`;

function isInitialFragment(fragment: ColdFragment, location: ParsedLocation) {
  // Hydration can canonicalize the query without changing the document or fragment target.
  return fragment.pathname === location.pathname && fragment.id === location.hash;
}

export function preserveColdFragmentScroll(location: ParsedLocation) {
  if (typeof window === "undefined") return false;
  const fragment = window.looplabColdFragment;
  return fragment !== undefined && fragment.input.signal.aborted && isInitialFragment(fragment, location);
}

export function finishColdFragmentNavigation(location: ParsedLocation) {
  const fragment = window.looplabColdFragment;
  if (!fragment) return;
  delete window.looplabColdFragment;
  document.documentElement.removeAttribute("data-cold-fragment");

  const hasUserInput = fragment.input.signal.aborted;
  fragment.input.abort();
  if (hasUserInput || scrollY !== 0 || !isInitialFragment(fragment, location)) return;

  // WebKit can leave the document at the top even after the initial route render.
  const target = document.getElementById(fragment.id);
  if (target?.getClientRects().length) target.scrollIntoView({ behavior: "instant" });
}
