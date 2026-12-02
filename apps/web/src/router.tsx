import { createRouter } from "@tanstack/react-router";
import { finishColdFragmentNavigation, preserveColdFragmentScroll } from "./lib/fragment-navigation";
import { routeTree } from "./routeTree.gen";

export function getRouter() {
  const router = createRouter({
    routeTree,
    scrollRestoration: ({ location }) => !preserveColdFragmentScroll(location),
    defaultPreload: "intent",
  });
  if (typeof window !== "undefined" && window.looplabColdFragment) {
    window.looplabColdFragment.pathname = router.state.location.pathname;
    // The router registers its own restoration listener during creation.
    const unsubscribe = router.subscribe("onRendered", ({ toLocation }) => {
      unsubscribe();
      finishColdFragmentNavigation(toLocation);
    });
  }
  return router;
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof getRouter>;
  }
}
