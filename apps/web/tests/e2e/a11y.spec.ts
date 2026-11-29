import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { open } from "./helpers";

const PAGES = [
  "/",
  "/learn/day3",
  "/learn/day5",
  "/lab",
  "/lab/moe",
  "/lab/loop",
  "/lab/architecture",
  "/workbench",
  "/assessment",
  "/references",
];

for (const path of PAGES) {
  for (const theme of ["night", "day"] as const) {
    test(`axe 零违规：${path}（${theme}）`, async ({ page }) => {
      await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
      await open(page, path);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
        .exclude(".katex-html")
        .analyze();
      const summary = result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.nodes[0]?.target.join(" ")}`);
      expect(summary).toEqual([]);
    });
  }
}
