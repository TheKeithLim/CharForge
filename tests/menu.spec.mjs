import { test, expect } from "@playwright/test";
import { PHONE, startHero, go } from "./helpers.mjs";

// The hero card's ⋯ menu must not be clipped by the card or run off the screen.
for (const [device, opts] of [["desktop", { viewport: { width: 1100, height: 800 } }], ["phone", { ...PHONE, viewport: { width: 360, height: 740 } }]]) {
  test(`hero card ⋯ menu is fully visible and clickable: ${device}`, async ({ browser }) => {
    const page = await (await browser.newContext(opts)).newPage();
    await startHero(page, "Thief Rogue");
    await startHero(page, "Life Cleric");
    await go(page, "#/");
    await page.locator(".char-actions .cf-drop button").first().click();
    const menu = page.locator(".cf-drop-menu");
    await expect(menu).toBeVisible();
    const vw = await page.evaluate(() => document.documentElement.clientWidth);
    const box = await menu.boundingBox();
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(vw);
    for (const name of ["Duplicate", "Print or PDF", "Export as a file", "Delete…"]) {
      const item = menu.getByRole("menuitem", { name });
      await item.scrollIntoViewIfNeeded();
      // The item itself is on top at its centre: not clipped away or covered by the next card.
      const hit = await item.evaluate((el) => {
        const r = el.getBoundingClientRect();
        const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return el === top || el.contains(top);
      });
      expect(hit, name).toBe(true);
    }
  });
}
