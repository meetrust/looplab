import { expect, test, type Locator } from "@playwright/test";
import { readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { expectNoHorizontalScroll, open } from "./helpers";

async function measureSelect(select: Locator, label: string) {
  await expect(select).toHaveAccessibleName(label);
  await expect(select).toBeEnabled();
  await select.focus();
  await expect(select).toBeFocused();
  const layout = await select.evaluate((element) => {
    element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    const control = element.getBoundingClientRect();
    const css = getComputedStyle(element);
    const arrow = element.nextElementSibling;
    const icon = arrow?.getBoundingClientRect();
    const token = Number.parseFloat(css.getPropertyValue("--sp-3"));
    const textRight = control.right - Number.parseFloat(css.borderRightWidth) - Number.parseFloat(css.paddingRight);
    return {
      native: element instanceof HTMLSelectElement && element.matches('.cn-input[data-slot="select"]'),
      wrapper: element.parentElement?.matches(".cn-select") ?? false,
      appearance: css.appearance,
      decorativeIcon: arrow?.matches('svg[aria-hidden="true"]') ?? false,
      pointerEvents: arrow ? getComputedStyle(arrow).pointerEvents : null,
      token,
      inset: icon ? control.right - icon.right : null,
      textGap: icon ? icon.left - textRight : null,
      verticalOffset: icon ? Math.abs((icon.top + icon.bottom - control.top - control.bottom) / 2) : null,
      arrowHitsControl: icon ? document.elementFromPoint((icon.left + icon.right) / 2, (icon.top + icon.bottom) / 2) === element : false,
    };
  });
  expect.soft(layout.native, `${label} 仍是原生 select`).toBe(true);
  expect.soft(layout.wrapper, `${label} 使用共享选择器外框`).toBe(true);
  expect.soft(layout.appearance, `${label} 关闭浏览器默认箭头`).toBe("none");
  expect.soft(layout.decorativeIcon, `${label} 的箭头不进入无障碍树`).toBe(true);
  expect.soft(layout.pointerEvents, `${label} 的箭头不截留指针`).toBe("none");
  expect.soft(layout.token, "Tight Surface --sp-3 为 12px").toBe(12);
  expect.soft(layout.inset ?? -1, `${label} 的箭头距外框 12px`).toBeCloseTo(layout.token, 1);
  expect.soft(layout.textGap ?? -1, `${label} 的文本与箭头之间仍有留白`).toBeGreaterThanOrEqual(4);
  expect.soft(layout.verticalOffset ?? Infinity, `${label} 的箭头垂直居中`).toBeLessThan(0.1);
  expect.soft(layout.arrowHitsControl, `${label} 箭头范围内仍可点击原生控件`).toBe(true);
  return { label, ...layout };
}

test("产品 TSX 的原生下拉统一由 NativeSelect 渲染", () => {
  const root = resolve(import.meta.dirname, "../../src");
  const sources = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".tsx") && !/\.(test|spec)\.tsx$/.test(entry.name))
    .map((entry) => resolve(entry.parentPath, entry.name))
    .filter((path) => !/(^|\/)(__fixtures__|fixtures)\//.test(relative(root, path)))
    .filter((path) => /<select\b/.test(readFileSync(path, "utf8")))
    .map((path) => relative(root, path));
  expect(sources).toEqual(["components/ui/native-select.tsx"]);
});

for (const path of ["/workbench", "/lab/ablation", "/learn/day7"]) {
  test(`${path} 的共享下拉在窄屏保留箭头留白、原生语义与结果切换`, async ({ page, isMobile }, testInfo) => {
    const width = isMobile ? 390 : 619;
    const theme = isMobile ? "night" : "day";
    await page.setViewportSize({ width, height: 900 });
    await page.addInitScript((value) => localStorage.setItem("looplab:theme", value), theme);
    const errors = await open(page, path);
    const controls: Awaited<ReturnType<typeof measureSelect>>[] = [];
    const check = async (label: string) => {
      const select = page.getByRole("combobox", { name: label, exact: true });
      controls.push(await measureSelect(select, label));
      return select;
    };

    const shard = await check("正式研究分片");
    await expect(shard).toHaveValue("vartrack-flops-main-1");
    await shard.selectOption("parens-data-main-1");
    await page.getByRole("button", { name: "查看正式研究" }).click();
    await expect(page.getByRole("link", { name: "下载原始 V2 JSON" })).toHaveAttribute("href", /parens-data-main-1\.json$/);

    const comparison = await check("对照与分层");
    await comparison.selectOption({ label: "D_loop_moe − A_dense · level-14-easy" });
    await expect(page.getByRole("table", { name: "分层 Seed 配对明细", exact: true })).toContainText("step-300 endpoint missing");

    const split = await check("评估数据划分");
    const strata = page.getByRole("table", { name: "跨 Seed 生成 EM", exact: true });
    const changedRow = strata
      .getByRole("row")
      .filter({ hasText: "24 · hard" })
      .filter({ has: page.getByRole("rowheader", { name: "D_loop_moe", exact: true }) });
    await expect(changedRow).toContainText("s0 118/128");
    await split.selectOption("validation");
    await expect(changedRow).toContainText("s0 119/128");

    const run = await check("查看 Run");
    await run.selectOption("parens-data-A_dense-s2");
    await expect(page.getByText("失败 · 计划终点缺失")).toBeVisible();

    await page.getByRole("button", { name: /载入仓库内置/ }).click();
    const routing = await check("路由负载（选择一组 MoE 运行）");
    await expect(page.getByRole("list", { name: /的专家负载份额$/ })).toHaveCount(4);
    await routing.selectOption("D_loop_moe-s0");
    await expect(page.getByRole("list", { name: /的专家负载份额$/ })).toHaveCount(6);
    await expectNoHorizontalScroll(page);
    expect(errors).toEqual([]);
    await testInfo.attach("native-select-geometry", {
      body: JSON.stringify({ width, theme, controls }, null, 2),
      contentType: "application/json",
    });
  });
}

const shardLabel = "正式研究分片";
const openStudy = "查看正式研究";

test("选择器边界：619 / 390 同一视口的昼夜主题保留箭头与文字间距", async ({ page, isMobile }, testInfo) => {
  const width = isMobile ? 390 : 619;
  await page.setViewportSize({ width, height: 900 });
  await page.addInitScript(() => localStorage.setItem("looplab:theme", "night"));
  const errors = await open(page, "/workbench");
  const html = page.locator("html");
  type SelectLayout = Awaited<ReturnType<typeof measureSelect>>;
  const snapshots: { night: SelectLayout[]; day: SelectLayout[] }[] = [];
  const compareThemes = async (labels: string[]) => {
    await expect(html).not.toHaveAttribute("data-theme", "day");
    const measure = (label: string) => measureSelect(page.getByRole("combobox", { name: label, exact: true }), label);
    const night = [];
    for (const label of labels) night.push(await measure(label));
    await page.getByRole("button", { name: "暗夜主题", exact: true }).click();
    await expect(html).toHaveAttribute("data-theme", "day");
    const day = [];
    for (const label of labels) day.push(await measure(label));
    expect(day).toEqual(night);
    await expectNoHorizontalScroll(page);
    await page.getByRole("button", { name: "白昼主题", exact: true }).click();
    snapshots.push({ night, day });
  };

  await page.getByRole("button", { name: /载入仓库内置/ }).click();
  await compareThemes([shardLabel, "路由负载（选择一组 MoE 运行）"]);
  await page.getByRole("button", { name: openStudy, exact: true }).click();
  await compareThemes(["对照与分层", "评估数据划分", "查看 Run"]);
  expect(errors).toEqual([]);
  await testInfo.attach("same-viewport-day-night", {
    body: JSON.stringify({ width, snapshots }, null, 2),
    contentType: "application/json",
  });
});

test("选择器边界：320px 真实键盘切换、箭头中心点按及长选项省略", async ({ page, isMobile, browserName }, testInfo) => {
  test.skip(isMobile, "此项验证 320px 视口的物理键盘快捷键及鼠标动作。");
  await page.setViewportSize({ width: 320, height: 780 });
  const errors = await open(page, "/workbench");
  const shard = page.getByRole("combobox", { name: shardLabel, exact: true });
  const launch = page.getByRole("button", { name: openStudy, exact: true });
  const tab = browserName === "webkit" ? "Alt+Tab" : "Tab";
  await launch.focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Shift+Tab" : "Shift+Tab");
  await expect(shard).toBeFocused();
  await expect(shard).toHaveValue("vartrack-flops-main-1");
  const keyboardFocus = await shard.evaluate((select) => ({
    focusVisible: select.matches(":focus-visible"),
    outlineWidth: Number.parseFloat(getComputedStyle(select).outlineWidth),
  }));
  expect(keyboardFocus.focusVisible).toBe(true);
  expect(keyboardFocus.outlineWidth).toBeGreaterThan(0);
  await page.keyboard.press("p");
  await expect(shard).toHaveValue("parens-data-main-1");

  const pointerProbe = await shard.evaluateHandle((select: HTMLSelectElement) => {
    const rect = (element: Element) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    const identify = (target: EventTarget | null) => (target instanceof Element ? { tag: target.tagName, id: target.id } : null);
    const measure = () => {
      const arrow = rect(select.nextElementSibling!);
      const center = { x: arrow.x + arrow.width / 2, y: arrow.y + arrow.height / 2 };
      const control = rect(select);
      const hit = document.elementFromPoint(center.x, center.y);
      return {
        arrow,
        center,
        control,
        position: { x: center.x - control.x - select.clientLeft, y: center.y - control.y - select.clientTop },
        scroll: { x: window.scrollX, y: window.scrollY, viewportY: window.visualViewport?.pageTop },
        connected: select.isConnected,
        hit: identify(hit),
        hitsSelect: hit === select,
      };
    };
    const measurePointer = (event: PointerEvent) => ({
      x: event.clientX,
      y: event.clientY,
      type: event.pointerType,
      trusted: event.isTrusted,
      target: identify(event.target),
      targetIsSelect: event.target === select,
      layout: measure(),
    });
    const diagnostic = {
      beforeScroll: measure(),
      stableFrames: null as { first: ReturnType<typeof measure>; second: ReturnType<typeof measure>; stable: boolean } | null,
      pointer: null as ReturnType<typeof measurePointer> | null,
    };
    document.addEventListener(
      "pointerdown",
      (event) => {
        diagnostic.pointer = measurePointer(event);
      },
      { capture: true, once: true },
    );
    select.addEventListener(
      "pointerdown",
      (event) => {
        select.setAttribute("data-test-arrow-pointer", `${event.pointerType}:${event.isTrusted}`);
      },
      { once: true },
    );
    return { diagnostic, measure };
  });
  const pointerDiagnostic = await pointerProbe.getProperty("diagnostic");
  try {
    await shard.scrollIntoViewIfNeeded();
    await expect
      .poll(
        () =>
          pointerProbe.evaluate(async ({ diagnostic, measure }) => {
            const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
            await nextFrame();
            const first = measure();
            await nextFrame();
            const second = measure();
            const stable = JSON.stringify(first) === JSON.stringify(second);
            diagnostic.stableFrames = { first, second, stable };
            return stable && second.connected && second.hitsSelect;
          }),
        { message: "箭头中心在连续绘制帧中稳定地命中原生 Select" },
      )
      .toBe(true);

    const position = await pointerDiagnostic.evaluate(({ stableFrames }) => stableFrames!.second.position);
    await shard.click({ position });
    await expect(shard).toHaveAttribute("data-test-arrow-pointer", "mouse:true");
    const { pointer } = await pointerDiagnostic.jsonValue();
    expect(pointer).toMatchObject({
      type: "mouse",
      trusted: true,
      target: { tag: "SELECT" },
      targetIsSelect: true,
      layout: { connected: true, hitsSelect: true },
    });
    expect(Math.abs(pointer!.x - pointer!.layout.center.x)).toBeLessThanOrEqual(1);
    expect(Math.abs(pointer!.y - pointer!.layout.center.y)).toBeLessThanOrEqual(1);
  } finally {
    await testInfo.attach("arrow-pointer-action", {
      body: JSON.stringify(await pointerDiagnostic.jsonValue(), null, 2),
      contentType: "application/json",
    });
    await pointerDiagnostic.dispose();
    await pointerProbe.dispose();
  }
  await page.keyboard.press("Escape");
  await page.keyboard.press(tab);
  await expect(launch).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("link", { name: "下载原始 V2 JSON" })).toHaveAttribute("href", /parens-data-main-1\.json$/);

  const contrast = page.getByRole("combobox", { name: "对照与分层", exact: true });
  const longOption = await contrast.evaluate(async (select: HTMLSelectElement) => {
    await document.fonts.ready;
    const style = getComputedStyle(select);
    const canvas = document.createElement("canvas");
    const context = canvas.getContext("2d")!;
    context.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const options = Array.from(select.options, ({ label, value }) => ({ label, value, textWidth: context.measureText(label).width }));
    return options.reduce((longest, candidate) => (candidate.textWidth > longest.textWidth ? candidate : longest));
  });
  await contrast.selectOption(longOption.value);
  const geometry = await contrast.evaluate((select: HTMLSelectElement) => {
    const css = getComputedStyle(select);
    return {
      value: select.value,
      label: select.selectedOptions[0]!.label,
      ellipsis: css.textOverflow,
      textBoxWidth: select.clientWidth - Number.parseFloat(css.paddingLeft) - Number.parseFloat(css.paddingRight),
      viewport: window.innerWidth,
      viewportHeight: window.innerHeight,
      documentWidth: document.documentElement.scrollWidth,
    };
  });
  expect(geometry.value).toBe(longOption.value);
  expect(geometry.label).toBe(longOption.label);
  expect(geometry.ellipsis).toBe("ellipsis");
  expect(longOption.textWidth).toBeGreaterThan(geometry.textBoxWidth);
  expect(geometry.viewport).toBe(320);
  expect(geometry.viewportHeight).toBe(780);
  await expectNoHorizontalScroll(page);
  const layout = await measureSelect(contrast, "对照与分层");
  expect(errors).toEqual([]);
  await testInfo.attach("long-option-320px", { body: await contrast.locator("..").screenshot(), contentType: "image/png" });
  await testInfo.attach("keyboard-pointer-and-clipping", {
    body: JSON.stringify({ keyboardFocus, keyboardValue: "parens-data-main-1", longOption, geometry, layout }, null, 2),
    contentType: "application/json",
  });
});

test("选择器边界：Chromium 强制颜色保留系统箭头和键盘焦点", async ({ page, isMobile, browserName }, testInfo) => {
  test.skip(browserName !== "chromium" || isMobile, "强制颜色验证由 Chromium 桌面项目提供。");
  await page.setViewportSize({ width: 320, height: 780 });
  await page.emulateMedia({ forcedColors: "active" });
  const errors = await open(page, "/workbench");
  const shard = page.getByRole("combobox", { name: shardLabel, exact: true });
  await page.getByRole("button", { name: openStudy, exact: true }).focus();
  await page.keyboard.press("Shift+Tab");
  await expect(shard).toBeFocused();
  const colors = await shard.evaluate((select) => {
    const css = getComputedStyle(select);
    const icon = getComputedStyle(select.nextElementSibling!);
    const systemSample = document.createElement("span");
    systemSample.style.color = "ButtonText";
    document.body.append(systemSample);
    const buttonText = getComputedStyle(systemSample).color;
    systemSample.remove();
    return {
      forcedColors: matchMedia("(forced-colors: active)").matches,
      focusVisible: select.matches(":focus-visible"),
      outlineStyle: css.outlineStyle,
      outlineWidth: Number.parseFloat(css.outlineWidth),
      arrowColor: icon.color,
      fieldColor: css.backgroundColor,
      buttonText,
    };
  });
  expect(colors).toMatchObject({ forcedColors: true, focusVisible: true, arrowColor: colors.buttonText });
  expect(colors.arrowColor).not.toBe(colors.fieldColor);
  expect(colors.outlineStyle).not.toBe("none");
  expect(colors.outlineWidth).toBeGreaterThan(0);
  const layout = await measureSelect(shard, shardLabel);
  await expectNoHorizontalScroll(page);
  expect(errors).toEqual([]);
  await testInfo.attach("forced-color-select", { body: await shard.locator("..").screenshot(), contentType: "image/png" });
  await testInfo.attach("forced-colors", { body: JSON.stringify({ colors, layout }, null, 2), contentType: "application/json" });
});
