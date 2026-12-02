import { expect, test } from "@playwright/test";
import { runSurfaceEngine } from "../../../../tools/surface-runtime.mjs";
import { expandAll, scanSurfaceGaps, surfaceGate } from "./surface-gap";
import { open } from "./helpers";

// The 17 historical scanner cases remain in 9276888. The 187 P2 fixtures are run by test:surface-contract.
test("product scan uses P2 strict results, preserves node identity and fails on independently reviewed scopes", async ({ page }) => {
  await open(page, "/references");
  const required = ['section[aria-labelledby="ref-h"] article.card'];
  const opts = { stateId: "references-product-drift", required };
  const direct = (await runSurfaceEngine(page, { root: "main", mode: "strict", required })).raw;
  const product = await scanSurfaceGaps(page, opts);
  expect(product).toEqual(direct);
  expect(product.schemaVersion).toBe(2);
  expect(product.engineVersion).toBe("1.1.0");
  expect(product.options).toEqual({ root: "main", required, forceVisibilityFallback: false });
  expect(product.scope?.id).not.toBe(product.options.root);
  await expect(page.locator(product.scope!.id)).toHaveCount(1);
  await expect(page.locator(product.scope!.id)).toHaveAttribute("id", "main");
  expect(product.coverage?.surfaces.filter((s) => s.selector.includes("article")).length).toBeGreaterThan(1);

  await page.evaluate(() => {
    const child = document.createElement("section");
    child.id = "surface-drift-child";
    child.dataset.tsScope = "";
    document.querySelector("main")!.append(child);
  });
  const nested = await scanSurfaceGaps(page, opts);
  expect(nested.scopes).toHaveLength(1);
  expect(nested.scopes[0]?.scopeStatus).toBe("not-applicable");
  expect(surfaceGate(nested).gatePassed).toBe(false);
  expect(surfaceGate(nested, { [nested.scopes[0]!.scope.id]: "The synthetic child is empty." }).scopes[1]?.status).toBe("not-applicable");
  await page.locator("#surface-drift-child").evaluate((el) => {
    el.innerHTML = '<div style="background: red; width: 200px; height: 40px">Unclassified panel</div>';
  });
  const review = await scanSurfaceGaps(page, opts);
  expect(review.scopes[0]?.scopeStatus).toBe("review");
  expect(surfaceGate(review).gatePassed).toBe(false);
  expect(surfaceGate((await runSurfaceEngine(page, { root: "main", mode: "fallback", required })).raw).reason).toBe("strict-mode-required");
  expect(surfaceGate((await runSurfaceEngine(page, { root: "#missing" })).raw).status).toBe("blocked");
});

test("expandAll reports a reachable control that makes no progress", async ({ page }) => {
  await page.setContent('<main><button data-surface-expand="stalled">Stalled</button></main>');
  const expansion = await expandAll(page);
  expect(expansion).toMatchObject({ initialEligible: 1, eligibleCount: 1, expandedCount: 0, remainingEligible: ["stalled Stalled"] });
});
