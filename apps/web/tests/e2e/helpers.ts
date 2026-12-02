import { expect, type Locator, type Page } from "@playwright/test";

export const ROUTES = [
  "/",
  "/learn/prep",
  "/learn/day1",
  "/learn/day2",
  "/learn/day3",
  "/learn/day4",
  "/learn/day5",
  "/learn/day6",
  "/learn/day7",
  "/review",
  "/lab",
  "/lab/tensor",
  "/lab/gradient",
  "/lab/softmax",
  "/lab/attention",
  "/lab/moe",
  "/lab/loop",
  "/lab/architecture",
  "/lab/ablation",
  "/workbench",
  "/assessment",
  "/references",
];

/** 打开页面并收集控制台错误；等待水合完成（Base UI 控件出现 data-* 状态）。 */
export async function open(page: Page, path: string) {
  const errors: string[] = [];
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(path, { waitUntil: "networkidle" });
  await page.waitForFunction(() => document.readyState === "complete");
  return errors;
}

export async function expectNoHorizontalScroll(page: Page) {
  // 与设定的视口宽度比较：移动端仿真下 innerWidth 会随溢出的内容一起变宽，比较它会漏报
  const w = page.viewportSize()!.width;
  const sw = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(sw, "页面不应横向滚动").toBeLessThanOrEqual(w);
}

/**
 * 在关卡里答一道题（不追求答对，只走通每种题型的交互）：
 * 单选 / 改法 / 分步推导选第一个候选；数值、形状、估算填一个合法值；排序保持初始顺序；
 * 预测–实验–解释：填预测并锁定，把实验调到题目要求的状态，再选一个解释。最后选信心。
 */
export async function answerCurrent(card: Locator) {
  const kind = await card.locator(".tk").first().textContent();
  switch (kind) {
    case "单选":
      await card.locator(".choice").first().click();
      break;
    case "数值":
      for (const input of await card.locator(".num-field input").all()) await input.fill("1");
      break;
    case "形状":
      await card.getByLabel("形状").fill("(1, 1)");
      break;
    case "估算":
      await card.getByLabel("估算值").fill("1e6");
      break;
    case "找错":
      await card.locator(".bug-line").first().click();
      await card.locator(".bug .choice").first().click();
      break;
    case "排序":
      break;
    case "分步推导":
      for (const step of await card.locator(".step").all()) await step.locator(".choice").first().click();
      break;
    case "预测–实验–解释": {
      await card.locator(".pee .num-field input").fill("1");
      await card.getByRole("button", { name: "锁定预测" }).click();
      // 把实验里属于目标状态的按钮都按下（因果实验的掩码开关默认打开）
      for (const goal of await card.locator(".xp [data-goal]").all()) {
        if ((await goal.getAttribute("aria-pressed")) !== "true") await goal.click();
      }
      await expect(card.getByText("已到达目标")).toBeVisible();
      await card.locator(".pee-part").last().locator(".choice").first().click();
      break;
    }
    default:
      throw new Error(`未知题型：${kind}`);
  }
  await card.getByRole("radio", { name: "猜的" }).click();
}

/**
 * 一组“上一题 / 下一题”是同一种按钮：都可用时外观完全一致（实线描边），
 * 停用后的样子也一致；只有可用与否改变外观。scope 内只能有一组。
 */
export async function expectPrevNextAlike(page: Page, scope: Locator) {
  const prev = scope.getByRole("button", { name: "上一题" });
  const next = scope.getByRole("button", { name: "下一题" });
  const look = (el: Element) => {
    const s = getComputedStyle(el);
    const box = el.getBoundingClientRect();
    return [
      s.borderTopWidth,
      s.borderTopStyle,
      s.borderTopColor,
      s.borderRadius,
      s.paddingLeft,
      s.paddingRight,
      s.backgroundColor,
      s.color,
      box.height,
    ].join(" ");
  };
  const settle = async () => {
    await page.mouse.move(0, 0);
    await page.waitForTimeout(400); // 等颜色过渡（dur 0.28s）结束
  };
  // 第一题：上一题停用、下一题可用；最后一题：反过来。两题的清单也能比较
  while (!(await prev.isDisabled())) await prev.click();
  await settle();
  const first = { prev: await prev.evaluate(look), next: await next.evaluate(look) };
  while (!(await next.isDisabled())) await next.click();
  await settle();
  const last = { prev: await prev.evaluate(look), next: await next.evaluate(look) };
  expect(last.prev, "可用时外观一致").toBe(first.next);
  expect(last.next, "停用时外观一致").toBe(first.prev);
  expect(first.next).toContain(" solid ");
  expect(first.prev).toContain(" dashed ");
  // 回到第一题，不改变调用方的位置
  while (!(await prev.isDisabled())) await prev.click();
}

/**
 * 等所有有限次的动画播完（判定、误区卡等的入场从 enter-opacity 淡入，约 0.28s），
 * 再做对比度一类的检查；无限循环的“进行中”动画不等。
 */
export async function settleAnimations(page: Page) {
  await page.waitForFunction(() =>
    document.getAnimations().every((a) => a.effect?.getTiming().iterations === Infinity || a.playState !== "running"),
  );
}

/** Use Safari's link-navigation shortcut on WebKit, where plain Tab may skip links. */
export async function focusLinkByKeyboard(page: Page, link: Locator) {
  const modifier = page.context().browser()?.browserType().name() === "webkit" ? "Alt+" : "";
  const keys = [`${modifier}Shift+Tab`, `${modifier}Tab`];
  await link.focus();
  await page.keyboard.press(keys[0]!);
  await expect(link).not.toBeFocused();
  await page.keyboard.press(keys[1]!);
  await expect(link).toBeFocused();
  return keys;
}
