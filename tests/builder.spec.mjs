// Starter heroes, the name prompt, Quick start cards and navigation.
import { test, expect } from "@playwright/test";
import { CHARS, storage, startHero, go } from "./helpers.mjs";

test("picking the same untouched starter twice reuses it", async ({ page }) => {
  await startHero(page);
  await page.goBack();
  await page.locator(".cf-starter", { hasText: "Life Cleric" }).click();
  await page.waitForURL(/#\/build\//);
  expect(await storage(page, CHARS)).toHaveLength(1);
});

test("once a starter is named, picking it again makes a new hero", async ({ page }) => {
  await startHero(page);
  await page.getByLabel(/Character name/).fill("Bramble");
  await page.goto("./");
  await page.locator(".cf-starter", { hasText: "Life Cleric" }).click();
  await page.waitForURL(/#\/build\//);
  expect(await storage(page, CHARS)).toHaveLength(2);
});

test("a starter opens without the name error, which appears after leaving the step", async ({ page }) => {
  await startHero(page);
  await expect(page.locator(".step-issues")).toHaveCount(0);
  await page.getByRole("button", { name: /Next: Review/ }).click();
  await page.getByRole("button", { name: /Back/ }).last().click();
  await expect(page.locator(".step-issues")).toContainText("Give your character a name");
});

test("the builder summary lists the missing name as the thing left to do", async ({ page }) => {
  await startHero(page);
  await expect(page.locator(".live-summary")).toContainText("Give your character a name");
  await expect(page.locator(".live-summary")).not.toContainText("Work through the steps");
});

test("the sheet treats a missing name as ready to play and links to the name field", async ({ page }) => {
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  await expect(page.locator(".todo-banner")).toHaveText(/Ready to play\. This hero has no name yet\./);
  await page.getByRole("button", { name: "Give them a name" }).click();
  await expect(page).toHaveURL(new RegExp(`#/build/${id}/details$`));
});

test("Quick start cards show icons and difficulty badges", async ({ page }) => {
  await page.goto("./");
  await page.getByRole("button", { name: /Build a new hero/ }).click();
  const cards = page.locator(".preset-card");
  await expect(cards).toHaveCount(4);
  await expect(cards.locator(".cf-diff")).toHaveText(["Easiest", "Easy", "Medium", "Tricky"]);
  const loaded = await cards.locator("img.opt-ic").evaluateAll((imgs) => imgs.map((i) => i.complete && i.naturalWidth > 0));
  expect(loaded).toEqual([true, true, true, true]);
});

test("Back on Rules goes home when the page was opened directly", async ({ page }) => {
  await page.goto("about:blank");
  await page.goto("./#/rules");
  await page.getByRole("button", { name: /Back/ }).first().click();
  await expect(page).toHaveURL(/\/(#\/?)?$/);
});

test("Back on Homebrew returns to the previous app screen", async ({ page }) => {
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  await go(page, "#/homebrew");
  await page.getByRole("button", { name: /Back/ }).first().click();
  await expect(page).toHaveURL(new RegExp(`#/sheet/${id}$`));
});

test("class cards are at least 250px wide on desktop", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/build/${id}/class`);
  const widths = await page.locator(".card-grid > *").evaluateAll((els) => els.map((e) => e.getBoundingClientRect().width));
  expect(widths.length).toBeGreaterThan(0);
  expect(Math.min(...widths)).toBeGreaterThanOrEqual(250);
});

test("the review step shows the character once, in one card, and Play! opens the sheet", async ({ page }) => {
  await page.goto("./");
  await page.locator(".cf-starter", { hasText: "Life Cleric" }).click();
  await page.waitForURL(/#\/build\//);
  const id = (await storage(page, CHARS))[0].id;
  for (const width of [1280, 390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(`./#/build/${id}/review`);
    const card = page.locator(".rv-card");
    await expect(card).toBeVisible();
    // The side summary isn't repeated next to it, and there are no other stat boxes.
    await expect(page.locator(".rail-right")).toBeHidden();
    await expect(page.locator(".mini-ab")).toHaveCount(0);
    await expect(card.locator(".rv-ab")).toHaveCount(6);
    await expect(card.locator(".rv-tile")).toHaveCount(5);
    // Rows are even: no box left alone on a row.
    const rows = async (sel) =>
      card.locator(sel).evaluateAll((els) => {
        const tops = new Map();
        for (const e of els) tops.set(Math.round(e.getBoundingClientRect().top), (tops.get(Math.round(e.getBoundingClientRect().top)) || 0) + 1);
        return [...tops.values()];
      });
    for (const n of await rows(".rv-ab")) expect(n, `${width}px abilities`).toBeGreaterThan(2);
    expect(await rows(".rv-tile"), `${width}px combat`).toEqual([5]);
  }
  await expect(page.getByRole("button", { name: /Open character sheet|Print a paper sheet|Open play sheet/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Play! →" }).click();
  await page.waitForURL(/#\/sheet\//);
});
