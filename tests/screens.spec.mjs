// Every main screen opens without errors and fits its width.
import { test, expect } from "@playwright/test";
import { PHONE, trackErrors, startHero, go } from "./helpers.mjs";

const screens = (id) => [
  ["Home", "#/"],
  ["Concept step", `#/build/${id}/concept`],
  ["Class step", `#/build/${id}/class`],
  ["Story step", `#/build/${id}/details`],
  ["Play sheet", `#/sheet/${id}`],
  ["Print view", `#/print/${id}`],
  ["Rules", "#/rules"],
  ["Homebrew", "#/homebrew"],
];

for (const [label, opts] of [["desktop", { viewport: { width: 1280, height: 850 } }], ["phone", PHONE]]) {
  test.describe(label, () => {
    test.use(opts);
    test("screens load without errors or sideways scrolling", async ({ page }) => {
      const errors = trackErrors(page);
      const id = await startHero(page);
      for (const [name, hash] of screens(id)) {
        await go(page, hash);
        await expect(page.locator("main"), name).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
        expect(overflow, `${name} scrolls sideways`).toBe(false);
      }
      expect(errors).toEqual([]);
    });
  });
}

test("desktop header stays on one row, even with a long name", async ({ page }) => {
  await startHero(page);
  await page.getByLabel(/Character name/).fill("Seraphina Wintermoor of the Silver Vale");
  const id = await page.evaluate(() => JSON.parse(localStorage.getItem("character-forge.characters.v1"))[0].id);
  await go(page, `#/sheet/${id}`);
  for (let w = 1300; w >= 900; w -= 50) {
    await page.setViewportSize({ width: w, height: 800 });
    const h = await page.locator(".topbar").evaluate((t) => t.getBoundingClientRect().height);
    expect(h, `header height at ${w}px`).toBeLessThan(80);
  }
});

test("phone: pinned sheet controls leave most of the screen for content", async ({ browser }) => {
  const page = await (await browser.newContext(PHONE)).newPage();
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  await page.mouse.wheel(0, 900);
  await page.waitForTimeout(300);
  const share = await page.evaluate(
    () =>
      [".cf-vitals", ".roll-tray", ".cf-qnav"]
        .map((s) => document.querySelector(s).getBoundingClientRect().height)
        .reduce((a, b) => a + b, 0) / innerHeight,
  );
  expect(share).toBeLessThan(0.3);
});

test("phone: the pinned vitals strip opens for damage and healing, then folds away", async ({ browser }) => {
  const page = await (await browser.newContext(PHONE)).newPage();
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const vitals = page.locator(".cf-vitals");
  await expect(vitals.getByRole("button", { name: "Damage", exact: true })).toBeVisible();
  await page.mouse.wheel(0, 900);
  await expect(vitals).toHaveClass(/stuck/);
  await expect(vitals.getByRole("button", { name: "Damage", exact: true })).toBeHidden();
  await vitals.getByRole("button", { name: "Damage or heal" }).click();
  await vitals.getByPlaceholder("Amount").fill("3");
  await vitals.getByRole("button", { name: "Damage", exact: true }).click();
  await expect(vitals).toContainText("Took 3 damage");
  await vitals.getByRole("button", { name: "Hide damage and healing" }).click();
  await expect(vitals.getByRole("button", { name: "Damage", exact: true })).toBeHidden();
});

test("phone: the closed dice bar stays on one row after taking damage", async ({ browser }) => {
  for (const width of [320, 390]) {
    const page = await (await browser.newContext({ ...PHONE, viewport: { width, height: 664 } })).newPage();
    const id = await startHero(page);
    await go(page, `#/sheet/${id}`);
    const vitals = page.locator(".cf-vitals");
    await vitals.getByPlaceholder("Amount").fill("3");
    await vitals.getByRole("button", { name: "Damage", exact: true }).click();
    // On one row, every item overlaps every other vertically.
    const oneRow = await page.locator(".roll-head > *").evaluateAll((els) => {
      const r = els.map((e) => e.getBoundingClientRect()).filter((b) => b.width > 1);
      return Math.max(...r.map((b) => b.top)) < Math.min(...r.map((b) => b.bottom));
    });
    expect(oneRow, `dice bar on one row at ${width}px after damage`).toBe(true);
    expect(await page.locator(".cf-advseg").evaluate((e) => e.getBoundingClientRect().height)).toBeLessThan(45);
  }
});
