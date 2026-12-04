import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalScroll, open } from "./helpers";

test.use({ viewport: { width: 320, height: 844 } });

async function tabToTable(page: Page, table: Locator) {
  for (let tabs = 0; tabs < 100; tabs++) {
    if (await table.evaluate((node) => node === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(table, "Tab 应能到达横向滚动表格").toBeFocused({ timeout: 1 });
}

function measure(table: Locator) {
  return table.evaluate((node) => {
    const region = node.getBoundingClientRect();
    const left = region.left + node.clientLeft;
    const right = left + node.clientWidth;
    const textRects: DOMRect[] = [];
    for (const cell of node.querySelectorAll("caption, th, td")) {
      const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT, {
        acceptNode(text) {
          if (!text.textContent?.trim() || text.parentElement?.closest(".katex-mathml, .sr-only")) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        },
      });
      for (let text = walker.nextNode(); text; text = walker.nextNode()) {
        const range = document.createRange();
        range.selectNodeContents(text);
        textRects.push(...range.getClientRects());
      }
    }
    return {
      left,
      right,
      contentLeft: Math.min(...textRects.map((rect) => rect.left)),
      contentRight: Math.max(...textRects.map((rect) => rect.right)),
      width: node.clientWidth,
      offset: node.scrollLeft,
      end: node.scrollWidth - node.clientWidth,
      pageOffset: window.scrollX,
    };
  });
}

async function reachEdge(page: Page, table: Locator, key: "ArrowRight" | "ArrowLeft") {
  const steps: number[] = [];
  let offset = (await measure(table)).offset;
  await expect(async () => {
    const current = await measure(table);
    expect(Math.abs(current.offset - offset), "连续滚动位置应覆盖所有列").toBeLessThanOrEqual(current.width);
    steps.push(current.offset);
    offset = current.offset;
    const clipped = key === "ArrowRight" ? current.contentRight - current.right : current.left - current.contentLeft;
    if (clipped > 1) await page.keyboard.press(key);
    expect(clipped, `${key} 应能露出表格末端文字`).toBeLessThanOrEqual(1);
  }).toPass({ intervals: [200], timeout: 15_000 });
  return steps;
}

for (const day of ["day1", "day2", "day3", "day4"]) {
  for (const theme of ["night", "day"] as const) {
    test(`课程表格可用键盘完整横向滚动：${day}（${theme}，320px）`, async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
      await open(page, `/learn/${day}`);
      await page.evaluate(() => document.fonts.ready);
      expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
      await expectNoHorizontalScroll(page);

      const names = day === "day2" ? [/^形状表：/, "Softmax 逐步计算表"] : [/^形状表：/];
      for (const name of names) {
        const table = page.getByRole("region", { name }).filter({ has: page.getByRole("table") });
        await expect(table).toHaveCount(1);
        await tabToTable(page, table);
        await expect(table).toBeFocused();
        await test.info().attach("focused-table-geometry", {
          body: JSON.stringify(
            await table.evaluate((node) => {
              const rect = node.getBoundingClientRect();
              return {
                label: node.getAttribute("aria-label"),
                top: rect.top,
                bottom: rect.bottom,
                viewHeight: innerHeight,
                scrollY,
                focused: node === document.activeElement,
              };
            }),
          ),
          contentType: "application/json",
        });
        await expect(table).toBeInViewport();
        await expect(table).toHaveCSS("overflow-x", "auto");

        const start = await measure(table);
        expect(start.pageOffset).toBe(0);
        expect(start.offset).toBe(0);
        expect(start.end).toBeGreaterThan(0);
        expect(start.contentLeft).toBeGreaterThanOrEqual(start.left - 1);
        expect(start.contentRight).toBeGreaterThan(start.right);

        const rightSteps = await reachEdge(page, table, "ArrowRight");
        await expect(table).toBeFocused();
        const rightEdge = await measure(table);
        expect(rightEdge.contentRight).toBeLessThanOrEqual(rightEdge.right + 1);
        expect(rightEdge.pageOffset).toBe(0);
        const leftSteps = await reachEdge(page, table, "ArrowLeft");
        await expect(table).toBeFocused();
        const leftEdge = await measure(table);
        expect(leftEdge.contentLeft).toBeGreaterThanOrEqual(leftEdge.left - 1);
        expect(leftEdge.pageOffset).toBe(0);
        await test.info().attach("lesson-table-keyboard", {
          body: JSON.stringify({ label: await table.getAttribute("aria-label"), start, rightSteps, rightEdge, leftSteps, leftEdge }),
          contentType: "application/json",
        });
        await page.keyboard.press("Tab");
        await expect(table).not.toBeFocused();
      }
    });
  }
}
