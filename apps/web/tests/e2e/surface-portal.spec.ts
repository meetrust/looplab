import { expect, type Locator, type Page, test } from "@playwright/test";
import { expectNoHorizontalScroll, open, settleAnimations } from "./helpers";
import { assertSurfaceGaps } from "./surface-gap";

const dialogSelector = '[role="alertdialog"]';
const learningSurfaces = ['[aria-labelledby="admin-h"] .stack.lg > figure', '[aria-labelledby="admin-h"] .stack.lg > .card'];

async function tabTo(page: Page, target: Locator, key = "Tab") {
  const visited = new Set<string>();
  while (!(await target.evaluate((node) => node === document.activeElement))) {
    const active = await page.evaluate(() => {
      const path = [];
      for (let node = document.activeElement; node; node = node.parentElement) {
        path.push(`${node.tagName}:${node.parentElement ? Array.from(node.parentElement.children).indexOf(node) : 0}`);
      }
      return path.join("/");
    });
    if (visited.has(active)) throw new Error(`键盘 ${key} 焦点循环后仍未到达 ${target}`);
    visited.add(active);
    await page.keyboard.press(key);
  }
}

async function captureFocus(page: Page, target: Locator, state: string) {
  await expect(target).toBeFocused();
  await target.scrollIntoViewIfNeeded();
  await settleAnimations(page);
  const geometry = await target.evaluate((node) => {
    const style = getComputedStyle(node);
    const clippingAncestors = [];
    for (let container = node.parentElement; container; container = container.parentElement) {
      const cs = getComputedStyle(container);
      if ([cs.overflowX, cs.overflowY].some((value) => value !== "visible") || cs.contain.includes("paint")) {
        clippingAncestors.push({
          element: container.tagName,
          id: container.id,
          className: container.className,
          rect: container.getBoundingClientRect().toJSON(),
          overflow: [cs.overflowX, cs.overflowY],
          contain: cs.contain,
        });
      }
    }
    return {
      label: node.getAttribute("aria-label") ?? node.textContent?.trim(),
      role: node.getAttribute("role") ?? node.tagName,
      rect: node.getBoundingClientRect().toJSON(),
      focusVisible: node.matches(":focus-visible"),
      outline: { style: style.outlineStyle, color: style.outlineColor, width: style.outlineWidth, offset: style.outlineOffset },
      clippingAncestors,
    };
  });
  const info = test.info();
  const path = info.outputPath(`${state}.png`);
  await page.screenshot({ path, caret: "hide" });
  await info.attach(`focus-${state}`, { path, contentType: "image/png" });
  await info.attach(`focus-${state}-geometry`, { body: JSON.stringify(geometry, null, 2), contentType: "application/json" });
  expect(geometry.focusVisible).toBe(true);
  expect(geometry.outline).toMatchObject({ style: "solid", width: "2px", offset: "3px" });
}

async function scanOpenDialog(page: Page, dialog: Locator, stateId: string) {
  const title = dialog.getByRole("heading", { name: "清除全部学习记录？" });
  await expect(title).toBeVisible();
  await expect(dialog.getByText(/浏览进度、能力自评、全部答题记录/)).toBeVisible();
  await expect(dialog.getByRole("button")).toHaveCount(2);
  expect(await dialog.evaluate((node) => node.closest("main"))).toBeNull();
  const layout = await dialog.evaluate((node) => {
    const rects = Array.from(
      node.querySelectorAll(
        "[data-slot='alert-dialog-title'], [data-slot='alert-dialog-description'], [data-slot='alert-dialog-footer'], button",
      ),
    ).map((el) => ({ slot: el.getAttribute("data-slot") ?? el.textContent?.trim(), rect: el.getBoundingClientRect().toJSON() }));
    const [title, description, footer, cancel, confirm] = rects.map((entry) => entry.rect);
    return {
      popup: node.getBoundingClientRect().toJSON(),
      rects,
      gapTitleDescription: description.top - title.bottom,
      gapDescriptionFooter: footer.top - description.bottom,
      actions: confirm.top >= cancel.bottom ? confirm.top - cancel.bottom : confirm.left - cancel.right,
      parent: node.parentElement?.parentElement?.tagName,
      viewport: { width: innerWidth, height: innerHeight, dpr: devicePixelRatio },
    };
  });
  await test.info().attach(`portal-${stateId}-layout`, { body: JSON.stringify(layout, null, 2), contentType: "application/json" });
  expect(layout.gapTitleDescription).toBeCloseTo(12, 0);
  expect(layout.gapDescriptionFooter).toBeCloseTo(20, 0);
  expect(layout.actions).toBeCloseTo(8, 0);
  expect(layout.popup.left).toBeGreaterThan(0);
  expect(layout.popup.right).toBeLessThan(layout.viewport.width);
  expect(layout.popup.top).toBeGreaterThan(0);
  expect(layout.popup.bottom).toBeLessThan(layout.viewport.height);

  const result = await assertSurfaceGaps(
    page,
    { stateId, proof: "Modal Portal 位于主区之外，标题、说明和两个动作可见，已测实际布局。", required: learningSurfaces, soft: true },
    test.info(),
  );
  expect(result.options.root).toBe("main");
  expect(result.scopes).toHaveLength(1);
  const scoped = result.scopes[0]!;
  expect(scoped.scope?.role).toBe("alertdialog");
  const rootId = scoped.scope!.id;
  expect(
    await dialog.evaluate((node, id) => document.querySelectorAll(id).length === 1 && document.querySelector(id) === node, rootId),
  ).toBe(true);
  expect(scoped.scopeStatus).toBe("pass");
  expect(scoped.coverage?.executedRules).toContain("surface-focus");
  expect(scoped.coverage?.surfaces).toHaveLength(0);
  expect(scoped.controlPairs).toHaveLength(1);
  expect(scoped.controlPairs[0]).toMatchObject({ scopeId: rootId, verdict: "ok", aLabel: "取消", bLabel: "删除全部记录" });
  const inDialog = await page.evaluate(
    ({ list, root }) => list.map((list) => list.map((id) => Boolean(document.querySelector(id)?.closest(root)))),
    {
      list: [
        [...result.pairs, ...result.controlPairs].flatMap((pair) => [pair.aSelector, pair.bSelector]),
        scoped.controlPairs.flatMap((pair) => [pair.aSelector, pair.bSelector]),
      ],
      root: dialogSelector,
    },
  );
  expect(inDialog[0]).not.toContain(true);
  expect(inDialog[1]).toEqual([true, true]);
  expect(result.coverage?.requiredMissing).toEqual([]);
  const participating = result.coverage!.surfaces.map((surface) => surface.selector);
  for (const selector of learningSurfaces) {
    await expect(page.locator(selector)).toHaveCount(1);
    expect(
      await page
        .locator(selector)
        .evaluate((node, paths) => paths.filter((path) => node === document.querySelector(path)).length, participating),
    ).toBe(1);
  }
}

for (const theme of ["night", "day"] as const) {
  test.describe(`Portal 与键盘 ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
    });

    for (const narrow of [false, true]) {
      test(`学习记录的真实 Portal · 打开、取消、Escape 和确认${narrow ? " · 320px" : ""}`, async ({ page, isMobile }) => {
        test.skip(narrow && !isMobile, "额外窄屏用移动项目运行");
        if (narrow) await page.setViewportSize({ width: 320, height: 844 });
        await open(page, "/");
        const info = test.info();
        const trigger = page.getByRole("button", { name: "清除全部学习记录" });
        const dialog = page.getByRole("alertdialog");
        const cancel = dialog.getByRole("button", { name: "取消" });
        const confirm = dialog.getByRole("button", { name: "删除全部记录" });
        const section = page.locator('[aria-labelledby="admin-h"]');
        const storage = () => page.evaluate(() => localStorage.getItem("looplab:progress"));
        expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
        await expect(section.getByText("最后更新 暂无记录")).toBeVisible();
        expect(await storage()).toBeNull();
        await assertSurfaceGaps(
          page,
          { stateId: "home-progress-empty", required: learningSurfaces, proof: "暂无记录且 localStorage 无记录。", soft: true },
          info,
        );

        await open(page, "/learn/day3");
        const intuition = page.locator("#s-intuition");
        await intuition.getByRole("button", { name: "标记本节已读" }).click();
        await expect(intuition.getByRole("button", { name: "已读，取消标记" })).toBeVisible();
        await page.locator("#s-criteria").getByRole("checkbox").first().click();
        await expect(page.locator(".toc-meta")).toContainText("掌握自评：1 / 5 项");
        await open(page, "/");
        await expect(section.getByText("已读 1 节")).toBeVisible();
        await expect(page.getByRole("link", { name: /继续学习：Transformer/ })).toBeVisible();
        const saved = await storage();
        expect(saved).toBeTruthy();
        await assertSurfaceGaps(
          page,
          {
            stateId: "home-progress-with-records",
            required: learningSurfaces,
            proof: "从课程标记已读及自评后，首页显示已读 1 节且本地有记录。",
            soft: true,
          },
          info,
        );

        await trigger.press("Enter");
        await scanOpenDialog(page, dialog, "progress-dialog-keyboard-open");
        await tabTo(page, cancel);
        await captureFocus(page, cancel, "progress-dialog-cancel-focus");
        await page.keyboard.press("Tab");
        await captureFocus(page, confirm, "progress-dialog-confirm-focus");
        await page.keyboard.press("Shift+Tab");
        await expect(cancel).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
        await expect(section.getByText("已读 1 节")).toBeVisible();
        expect(await storage()).toBe(saved);
        await captureFocus(page, trigger, "progress-dialog-focus-restored");
        const afterCancel = await assertSurfaceGaps(
          page,
          {
            stateId: "progress-dialog-cancelled",
            required: learningSurfaces,
            proof: "用键盘取消，弹窗已卸载，焦点返回触发按钮，存储字节未变。",
            soft: true,
          },
          info,
        );
        expect(afterCancel.scopes).toEqual([]);

        await page.keyboard.press("Enter");
        await expect(dialog).toBeVisible();
        await page.keyboard.press("Escape");
        await expect(dialog).toHaveCount(0);
        await expect(trigger).toBeFocused();
        expect(await storage()).toBe(saved);
        const afterEscape = await assertSurfaceGaps(
          page,
          { stateId: "progress-dialog-escape-closed", required: learningSurfaces, proof: "按 Escape 关闭弹窗且未改变记录。", soft: true },
          info,
        );
        expect(afterEscape.scopes).toEqual([]);

        if (isMobile) {
          await trigger.tap();
          await scanOpenDialog(page, dialog, "progress-dialog-touch-open");
          await confirm.tap();
        } else {
          await page.keyboard.press("Enter");
          await scanOpenDialog(page, dialog, "progress-dialog-keyboard-reopened");
          await tabTo(page, confirm);
          await page.keyboard.press("Enter");
        }
        await expect(dialog).toHaveCount(0);
        await expect(section.getByText("已读 0 节")).toBeVisible();
        await expect(page.getByRole("link", { name: /继续学习：Transformer/ })).toHaveCount(0);
        expect(await storage()).toBeNull();
        const afterConfirm = await assertSurfaceGaps(
          page,
          {
            stateId: "progress-dialog-confirmed",
            required: learningSurfaces,
            proof: "确认删除后，弹窗已卸载，首页与本地存储均清空。",
            soft: true,
          },
          info,
        );
        expect(afterConfirm.scopes).toEqual([]);
        await expectNoHorizontalScroll(page);

        await page.evaluate(() => localStorage.setItem("looplab:progress", "{broken"));
        await page.reload({ waitUntil: "networkidle" });
        await expect(section.getByText("旧记录无法读取，已重新开始")).toBeVisible();
        await expect(section.getByText("已读 0 节")).toBeVisible();
        const backup = await page.evaluate(() => localStorage.getItem("looplab:progress:backup"));
        expect(backup).toBe("{broken");
        await assertSurfaceGaps(
          page,
          {
            stateId: "home-progress-corrupt-record-recovered",
            required: [...learningSurfaces, '[aria-labelledby="admin-h"] .note.warn'],
            expectedTheme: theme,
            proof: "加载无法解析的记录后显示恢复说明，记录为空且保留了原始字节的备份。",
            soft: true,
          },
          info,
        );
      });
    }

    test("真实 Tab 导航与课程折叠题的焦点环", async ({ page, isMobile, browserName }) => {
      await open(page, "/");
      expect(await page.evaluate(() => document.documentElement.dataset.theme ?? "night")).toBe(theme);
      // WebKit's default Tab traversal skips links in this browser profile.
      const linkKey = browserName === "webkit" ? "Alt+Tab" : "Tab";
      await page.keyboard.press(linkKey);
      await captureFocus(page, page.getByRole("link", { name: "跳到正文" }), "keyboard-skip-link");
      if (isMobile) {
        const menu = page.getByRole("button", { name: "打开菜单" });
        await tabTo(page, menu);
        await captureFocus(page, menu, "keyboard-mobile-menu");
        await page.keyboard.press("Enter");
      }
      const nav = page.getByRole("navigation", { name: isMobile ? "主导航（菜单）" : "主导航", exact: true });
      await expect(nav.getByRole("link")).toHaveCount(7);
      const lesson = nav.getByRole("link", { name: /课程/ });
      await tabTo(page, lesson, linkKey);
      await captureFocus(page, lesson, "keyboard-course-nav");
      await assertSurfaceGaps(
        page,
        {
          root: "header.nav",
          stateId: "keyboard-navigation",
          expectedTheme: theme,
          proof: isMobile
            ? `用 ${linkKey} 到跳转链接，经键盘打开移动菜单后用 ${linkKey} 到课程入口。`
            : `用 ${linkKey} 到跳转链接并进入主导航的课程入口。`,
          allowNA: { "header.nav": "导航链接属于控件，未声明内容表面，另行保存实际键盘与截图。" },
          soft: true,
        },
        test.info(),
      );
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(/\/learn\/day1$/);

      await open(page, "/learn/day3");
      const drill = page.getByRole("region", { name: /为什么除以/ });
      const hint = drill.getByRole("button", { name: /展开第 1 级提示/ });
      const answer = drill.getByRole("button", { name: "查看答案", exact: true });
      await hint.press("Enter");
      await expect(drill.locator(".hint-list li")).toHaveCount(1);
      await tabTo(page, answer);
      await captureFocus(page, answer, "keyboard-drill-answer");
      await page.keyboard.press("Enter");
      await expect(drill.getByRole("button", { name: "收起答案", exact: true })).toHaveAttribute("aria-expanded", "true");
      await expect(drill.locator(".answer")).toBeVisible();
      await assertSurfaceGaps(
        page,
        {
          stateId: "keyboard-course-drill-open",
          proof: "用键盘展开一级提示、Tab 到答案按钮、Enter 展开答案，保留真实焦点图像。",
          soft: true,
        },
        test.info(),
      );
    });
  });
}
