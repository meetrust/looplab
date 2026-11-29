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
  const [sw, w] = await page.evaluate(() => [document.documentElement.scrollWidth, window.innerWidth]);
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
      await card.locator('.pee input[inputmode="decimal"]').fill("1");
      await card.getByRole("button", { name: "锁定预测" }).click();
      const xp = card.locator(".xp");
      const target = await xp.getAttribute("data-target");
      const tau = card.getByRole("button", { name: `τ = ${target}`, exact: true });
      if (await tau.count()) await tau.click();
      else {
        await xp.getByRole("group").getByRole("button", { name: target!, exact: true }).click();
        await expect(xp.getByRole("switch")).toBeChecked();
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
