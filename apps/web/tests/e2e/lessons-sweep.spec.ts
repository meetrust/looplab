import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { answerCurrent, open, settleAnimations } from "./helpers";
import { expandAll, assertSurfaceGaps } from "./surface-gap";

/** 逐课把每张课内题卡作答、核对一遍：所有判定、误区卡和解释同时展开时，整页仍然零违规。 */

const LESSONS = ["prep", "day1", "day2", "day3", "day4", "day5", "day6", "day7"];

for (const theme of ["night", "day"] as const) {
  for (const lesson of LESSONS) {
    test(`${lesson}（${theme}）：每个课内题卡都能作答与核对，全部判定后 axe 零违规、无控制台错误`, async ({ page, isMobile }) => {
      test.skip(isMobile, "布局由其他用例在 390px 下检查；这里逐题作答，只在桌面跑一遍");
      const errors: string[] = [];
      page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
      page.on("pageerror", (e) => errors.push(e.message));
      await page.addInitScript((t) => localStorage.setItem("looplab:theme", t), theme);
      await open(page, `/learn/${lesson}`);
      const pending = () => page.locator(".qcard:not([data-skip])").filter({ has: page.getByRole("button", { name: "核对答案" }) });
      const cards = pending();
      const n = await cards.count();
      expect(n).toBeGreaterThan(0);
      let checked = 0;
      for (let i = 0; i < n; i++) {
        const next = pending().first();
        if ((await next.count()) === 0) break;
        // 核对后“核对答案”会消失，先给这张卡打上记号，后面的定位才不会跳到下一张
        await next.evaluate((el, k) => el.setAttribute("data-sweep", String(k)), i);
        const card = page.locator(`.qcard[data-sweep="${i}"]`);
        const kind = await card.locator(".tk").first().textContent();
        if (kind === "分步推导") {
          // 练习模式下分步推导逐步核对，由 quiz.spec 覆盖；这里只确认它能渲染
          await expect(card.locator(".step").first()).toBeVisible();
          await card.evaluate((el) => el.setAttribute("data-skip", ""));
          continue;
        }
        await card.scrollIntoViewIfNeeded();
        await answerCurrent(card);
        const check = card.getByRole("button", { name: "核对答案" });
        await expect(check).toBeEnabled();
        await check.click();
        await expect(card.locator(".qfeedback")).toContainText(/回答正确|部分正确|回答不对/);
        checked++;
      }
      expect(checked).toBeGreaterThan(0);
      // 最后一张卡的判定入场动画结束后再测对比度
      await settleAnimations(page);
      const result = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa", "best-practice"])
        .exclude(".katex-html")
        .analyze();
      expect(result.violations.map((v) => `${v.id}: ${v.nodes.map((x) => x.target.join(" ")).join(", ")}`)).toEqual([]);
      // 全部判定、误区卡与解释展开后，再把练习的提示与答案全部打开：相邻独立表面仍不相接、不过近
      await assertSurfaceGaps(
        page,
        { stateId: `${lesson}-questions-all-graded`, soft: true, proof: "逐题提交可直接核对的题卡，实际判定出现并执行 axe。" },
        test.info(),
      );
      const expansion = await expandAll(page);
      await assertSurfaceGaps(
        page,
        { stateId: `${lesson}-graded-all-expanded`, soft: true, proof: "逐题提交后，已完成所有可展开项，并保存展开统计。", expansion },
        test.info(),
      );
      expect(errors).toEqual([]);
    });
  }
}
