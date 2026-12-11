// Full rules text from the SRD 5.1 (CC-BY-4.0): spells, features, traits, conditions.
import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { trackErrors, startHero, go } from "./helpers.mjs";

const srd = JSON.parse(readFileSync(new URL("../srd.json", import.meta.url), "utf8"));

test("srd.json holds the SRD text the app looks up", () => {
  expect(Object.keys(srd.s).length).toBe(319);
  const fb = srd.s.fireball;
  expect(fb.h).toBe("3rd-level evocation");
  expect(fb.r).toBe("150 feet");
  expect(fb.p[0]).toContain("8d6 fire damage");
  expect(fb.p.at(-1)[0]).toBe("At Higher Levels.");
  // proper-name spells are stored under the app's ids
  expect(srd.s["melfs-acid-arrow"].p[0]).toMatch(/shimmering green arrow/);
  // flattened PDF tables were rebuilt as tables
  const conf = srd.s.confusion.p.find((p) => p.th);
  expect(conf.th).toEqual(["d10", "Behavior"]);
  expect(conf.tr).toHaveLength(4);
  expect(srd.c.exhaustion.find((p) => p.th).tr).toHaveLength(6);
  // nothing from the PDF's page furniture leaks in
  const all = JSON.stringify(srd);
  expect(all).not.toMatch(/Not for resale|System Reference Document 5\.1 \d|\t/);
});

test("sheet features expand to the full SRD text, with the CC-BY credit", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Life Cleric");
  await go(page, `#/sheet/${id}`);
  await page.getByRole("tab", { name: "Features" }).click();
  const li = page.locator("#sec-features ul.features > li", { has: page.locator("strong", { hasText: /^Disciple of Life$/ }) });
  const det = li.locator("details.cf-srd");
  await expect(det).toBeVisible();
  await det.locator("summary").click();
  await expect(det.locator(".cf-srd-body")).toContainText("2 + the spell’s level");
  await expect(det.locator(".cf-srd-src")).toContainText("System Reference Document 5.1");
  await expect(det.locator(".cf-srd-src a")).toHaveAttribute("href", /creativecommons\.org\/licenses\/by\/4\.0/);
  // racial traits and the background feature too
  const dark = page.locator("#sec-features ul.features > li", { has: page.locator("strong", { hasText: /^Darkvision$/ }) });
  await dark.locator("summary").click();
  await expect(dark.locator(".cf-srd-body")).toContainText("shades of gray");
  // footer carries the full attribution
  await expect(page.locator(".sheet-foot")).toContainText("Creative Commons Attribution 4.0 International License");
  expect(errors).toEqual([]);
});

test("features outside the SRD say so", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Champion Fighter");
  await go(page, `#/sheet/${id}`);
  await page.getByRole("tab", { name: "Features" }).click();
  const li = page.locator("#sec-features ul.features > li", { has: page.locator("strong", { hasText: /^Military Rank$/ }) });
  await expect(li.locator(".cf-nosrd")).toHaveText("Not in the SRD: summary only.");
  // the chosen fighting style's text is included with Fighting Style
  const fs = page.locator("#sec-features ul.features > li", { has: page.locator("strong", { hasText: /^Fighting Style$/ }) });
  await fs.locator("summary").click();
  await expect(fs.locator(".cf-srd-sel")).toHaveCount(1);
});

test("a spell row's ▾ opens the full text below it", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Life Cleric");
  await go(page, `#/sheet/${id}`);
  const row = page.locator("#sec-spells .spell-row", { hasText: /^Bless/ });
  await expect(row.locator(".spell-name .spell-link")).toBeHidden();
  const tog = row.getByRole("button", { name: "Show full rules text of Bless" });
  await tog.click();
  const panel = row.locator(".cf-srd-row");
  await expect(panel.locator(".cf-srd-meta")).toContainText("1st-level enchantment · Casting time 1 action · Range 30 feet");
  await expect(panel).toContainText("add the number rolled to the attack roll or saving throw");
  // the panel spans the row, under the name and the buttons
  const [p, line] = [await panel.boundingBox(), await row.locator(".spell-line").boundingBox()];
  expect(p.y).toBeGreaterThan(line.y + line.height - 1);
  await row.getByRole("button", { name: "Hide full rules text of Bless" }).click();
  await expect(panel).toHaveCount(0);
});

test("builder: ¶ opens the full text in a dialog; non-SRD spells say so", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Evocation Wizard");
  await go(page, `#/build/${id}/spells`);
  await page.getByRole("button", { name: "Full rules text of Fire Bolt" }).first().click();
  const dlg = page.getByRole("dialog", { name: "Fire Bolt" });
  await expect(dlg).toContainText("1d10 fire damage");
  await page.keyboard.press("Escape");
  await expect(dlg).toHaveCount(0);
  await page.getByRole("button", { name: "Full rules text of Blade Ward" }).first().click();
  await expect(page.getByRole("dialog", { name: "Blade Ward" })).toContainText("Not in the SRD: summary only.");
  await page.getByRole("button", { name: "Close" }).click();
  expect(errors).toEqual([]);
});

test("the old wikidot links are gone", async ({ page }) => {
  const id = await startHero(page, "Evocation Wizard");
  await go(page, `#/build/${id}/spells`);
  await expect(page.locator('a[href*="wikidot"]')).toHaveCount(0);
  expect(readFileSync(new URL("../app.js", import.meta.url), "utf8")).not.toContain("wikidot");
});

test("rules-term tooltips add the SRD text under the app's own line", async ({ page }) => {
  const errors = trackErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Champion Fighter");
  await go(page, `#/sheet/${id}`);
  await page.locator(".term-btn:visible", { hasText: /^Initiative/ }).first().focus();
  const tip = page.locator(".val:focus-within > .tip").first();
  await expect(tip.locator(".tip-what")).toContainText("Highest goes first");
  await expect(tip.locator(".tip-srd")).toContainText("Initiative determines the order of turns");
  await expect(tip.locator(".tip-srd-h")).toContainText("SRD 5.1");
  // the SRD part scrolls instead of running off the screen
  const h = await tip.locator(".tip-srd").evaluate((e) => e.getBoundingClientRect().height);
  expect(h).toBeLessThanOrEqual(241);
  expect(errors).toEqual([]);
});

test("weapon property tooltips quote the SRD", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  const id = await startHero(page, "Champion Fighter");
  await go(page, `#/sheet/${id}`);
  await page.getByRole("tab", { name: "Gear" }).click();
  await page.locator(".term-btn:visible", { hasText: /^versatile/ }).first().focus();
  const tip = page.locator(".val:focus-within > .tip").first();
  await expect(tip.locator(".tip-srd")).toContainText("This weapon can be used with one or two hands");
  expect(Object.keys(srd.g).filter((k) => k.startsWith("prop:")).sort()).toEqual(
    ["ammunition", "finesse", "heavy", "improvised", "light", "loading", "martial", "range", "reach", "simple", "special", "thrown", "two-handed", "versatile"].map((p) => `prop:${p}`),
  );
});
