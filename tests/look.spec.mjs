// Contrast and the browser theme colour.
import { test, expect } from "@playwright/test";
import { PHONE, startHero, go, contrastFailures } from "./helpers.mjs";

for (const colorScheme of ["light", "dark"]) {
  for (const [device, opts] of [["desktop", { viewport: { width: 1366, height: 900 } }], ["phone", PHONE]]) {
    test(`text meets WCAG AA contrast: ${colorScheme}, ${device}`, async ({ browser }) => {
      const page = await (await browser.newContext({ ...opts, colorScheme })).newPage();
      await page.goto("./");
      const found = await contrastFailures(page);
      const id = await startHero(page);
      for (const hash of [`#/build/${id}/details`, `#/build/${id}/class`, "#/", `#/sheet/${id}`]) {
        await go(page, hash);
        await page.waitForTimeout(250);
        found.push(...(await contrastFailures(page)));
      }
      expect([...new Set(found)]).toEqual([]);
    });
  }
}

test("browser theme colour follows the header", async ({ browser }) => {
  for (const colorScheme of ["light", "dark"]) {
    const page = await (await browser.newContext({ colorScheme })).newPage();
    const check = async () => {
      await page.waitForTimeout(100);
      const [meta, header] = await page.evaluate(() => [
        document.querySelector('meta[name="theme-color"]').content,
        getComputedStyle(document.querySelector(".topbar")).backgroundColor,
      ]);
      expect(meta, colorScheme).toBe(header);
    };
    await page.goto("./");
    await check();
    const id = await startHero(page);
    await check();
    await go(page, `#/sheet/${id}`);
    await check();
  }
});
