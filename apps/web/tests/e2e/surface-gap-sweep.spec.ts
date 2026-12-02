import { expect, test } from "@playwright/test";
import { ROUTES, open } from "./helpers";
import { assertSurfaceGaps, expandAll } from "./surface-gap";

const routes = [...ROUTES, "/no-such-page"];
const lessons = [".lesson-head .grid > .card", "#s-mistakes .calib-card"];
const lab = ["figure.lab", "main > .note"];
const requiredByRoute: Record<string, string[]> = {
  "/": ['section[aria-labelledby="admin-h"] figure.fig', 'section[aria-labelledby="admin-h"] .card'],
  "/review": [".review-stats > .stat", '#main section[aria-labelledby="rv-h"] .empty'],
  "/lab": ['section[aria-labelledby="lab-list-h"] a.lab-card'],
  "/workbench": [
    'section[aria-labelledby="wb-arch-h"] figure',
    'section[aria-labelledby="wb-budget-h"] figure.lab',
    'section[aria-labelledby="wb-abl-h"] figure.lab',
  ],
  "/assessment": ['section[aria-labelledby="as-defense-h"] details.drill', 'section[aria-labelledby="as-defense-h"] .note'],
  "/references": ['section[aria-labelledby="ref-h"] article.card', 'section[aria-labelledby="ref-h"] .note'],
  "/no-such-page": ['section[aria-labelledby="nf-lessons"]', 'section[aria-labelledby="nf-labs"]'],
};

for (const theme of ["night", "day"] as const) {
  for (const path of routes) {
    for (const mobile of [false, true]) {
      for (const width of mobile ? [390, 360, 320] : [1440, 1024, 760]) {
        test(`surface-gap static ${path} ${theme} ${width}px`, async ({ page, isMobile }, info) => {
          test.skip(isMobile !== mobile, "The other device project owns this width");
          await page.setViewportSize({ width, height: page.viewportSize()!.height });
          await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
          await page.emulateMedia({ reducedMotion: "reduce" });
          const documentResponse = page.waitForResponse(
            (response) => response.request().isNavigationRequest() && new URL(response.url()).pathname === path,
          );
          const errors = await open(page, path);
          const status = (await documentResponse).status();
          const is404 = path === "/no-such-page";
          expect(status).toBe(is404 ? 404 : 200);
          await expect(page.locator("main")).toHaveCount(1);
          await expect(page.locator("main h1")).toBeVisible();
          await expect.poll(() => page.locator("html").getAttribute("data-theme")).toBe(theme === "day" ? "day" : null);
          const proof = `HTTP ${status} · ${(await page.locator("main h1").innerText()).trim()}`;
          const required = requiredByRoute[path] ?? (path.startsWith("/learn/") ? lessons : lab);
          const options = { required, expectedTheme: theme, soft: true };
          await assertSurfaceGaps(page, { ...options, stateId: "default", proof }, info);
          const expansion = await expandAll(page);
          await assertSurfaceGaps(page, { ...options, stateId: "expanded", proof, expansion }, info);
          expect.soft(expansion.remainingEligible, "Visible expansion steps still present").toEqual([]);
          const unexpectedErrors =
            is404 && errors[0]?.startsWith("Failed to load resource: the server responded with a status of 404") ? errors.slice(1) : errors;
          expect.soft(unexpectedErrors, "Console errors").toEqual([]);
        });
      }
    }
  }
}
