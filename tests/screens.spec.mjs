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

test("phone: tapping a term keeps its tooltip on screen", async ({ browser }) => {
  const page = await (await browser.newContext(PHONE)).newPage();
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  for (const name of ["Strength", "Constitution", "Charisma"]) {
    await page.locator(".abilities").getByText(name, { exact: true }).first().tap();
    // The open tooltip's left and right edges, once one is showing.
    const edges = () =>
      page.evaluate(() => {
        const r = [...document.querySelectorAll(".tip")]
          .map((t) => t.getBoundingClientRect())
          .find((b) => b.width > 0);
        return r ? [Math.round(r.left), Math.round(r.right)] : null;
      });
    await expect.poll(edges, { message: `${name} tooltip is shown` }).not.toBeNull();
    const [left, right] = await edges();
    expect(left, `${name} tooltip left edge`).toBeGreaterThanOrEqual(0);
    expect(right, `${name} tooltip right edge`).toBeLessThanOrEqual(390);
    await page.evaluate(() => document.activeElement.blur());
  }
});

test("desktop: a hero card shows its class icon and keeps its buttons on one row", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await startHero(page);
  await page.goto("./");
  const card = page.locator(".char-card").first();
  await expect(card.locator("img.char-classic")).toBeVisible();
  const mids = await card
    .locator(".char-actions > *")
    .evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2)));
  expect(Math.max(...mids) - Math.min(...mids)).toBeLessThan(6);
});

test("the sheet's Rest menu offers a short and a long rest", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  await page.getByRole("button", { name: "Take a short or long rest" }).click();
  await expect(page.getByRole("menuitem", { name: /Short rest/ })).toBeVisible();
  await page.getByRole("menuitem", { name: /Long rest/ }).click();
  await expect(page.getByRole("menuitem", { name: /Long rest/ })).toHaveCount(0);
});

test("conditions list opens and closes with a clearly named toggle", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const more = page.getByRole("button", { name: /^Show \d+ more/ });
  await more.click();
  await expect(page.getByRole("button", { name: "+ Petrified" })).toBeVisible();
  await page.getByRole("button", { name: /^Show fewer/ }).click();
  await expect(page.getByRole("button", { name: "+ Petrified" })).toHaveCount(0);
  await expect(more).toBeVisible();
});

test("Actions heading lists the options, and All actions expands the full list", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page, "Champion Fighter");
  await go(page, `#/sheet/${id}`);
  expect(await page.locator(".act-action h4").innerText()).toBe("Actions – Attack, Cast a Spell, Dash, Dodge, Help, Hide…");
  const all = page.locator(".cf-all-acts");
  await expect(all.getByText("Grapple", { exact: true })).toBeHidden();
  await all.getByText("All actions").click();
  for (const a of ["Attack", "Grapple", "Shove", "Dash", "Disengage", "Dodge", "Help", "Hide", "Ready", "Search", "Use an Object"])
    await expect(all.getByText(a, { exact: true })).toBeVisible();
});

test("tooltips are readable in dark mode", async ({ browser }) => {
  const page = await (await browser.newContext({ colorScheme: "dark", viewport: { width: 1280, height: 800 } })).newPage();
  const id = await startHero(page, "Champion Fighter");
  await go(page, `#/sheet/${id}`);
  await page.locator(".act-action h4 .term-btn").hover();
  const [bg, fg] = await page.locator(".act-action h4 .tip").evaluate((t) => {
    const cs = getComputedStyle(t);
    return [cs.backgroundColor, getComputedStyle(t.querySelector(".tip-what")).color];
  });
  // Luminance from an rgb() string.
  const lum = (c) => {
    const [r, g, b] = c.match(/\d+(\.\d+)?/g).slice(0, 3).map((v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a);
  expect((hi + 0.05) / (lo + 0.05)).toBeGreaterThan(4.5);
});

test("the sheet lists all 18 skills with no filter, and the legend shows only expertise", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await page.evaluate(() => localStorage.setItem("cf.skillFilter", "trained"));
  await go(page, `#/sheet/${id}`);
  await expect(page.getByRole("radiogroup", { name: "Which skills to show" })).toHaveCount(0);
  const visible = await page.locator("#sec-skills .checklist li").evaluateAll((els) => els.filter((e) => e.offsetParent).length);
  expect(visible).toBe(18);
  expect((await page.locator("#sec-skills p.legend").innerText()).trim()).toBe("expertise");
});

test("spell slots toggle by tapping, with no Use 1 / Undo buttons", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const row = page.locator(".slot-level").first();
  await expect(row.getByRole("button", { name: /Use 1|Undo/ })).toHaveCount(0);
  await expect(row).toContainText("2 left");
  const box = row.locator(".slot-tile").first();
  await box.click();
  await expect(row).toContainText("1 left");
  await row.locator(".slot-tile").first().click();
  await expect(row).toContainText("2 left");
});

test("every spell has the same Cast button, on the spell's own line", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const rows = page.locator("#sec-spells .spell-row");
  const n = await rows.count();
  expect(n).toBeGreaterThan(5);
  const info = await rows.evaluateAll((els) =>
    els.map((r) => {
      const b = r.querySelector(".spell-actions button");
      const line = r.querySelector(".spell-line").getBoundingClientRect();
      const br = b?.getBoundingClientRect();
      return { name: r.querySelector(".spell-line").innerText.split("\n")[0], text: b?.innerText.trim(), icon: !!b?.querySelector("svg"), sameLine: !!br && br.top < line.bottom && br.bottom > line.top };
    }),
  );
  for (const r of info) {
    expect(r.text, `${r.name} Cast button`).toBe("Cast");
    expect(r.icon, `${r.name} Cast has no icon`).toBe(false);
    expect(r.sameLine, `${r.name} Cast on its line`).toBe(true);
  }
});

test("Notes comes before Personality traits", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const heads = await page.locator(".sheet-story h3").allInnerTexts();
  expect(heads.slice(0, 2)).toEqual(["Notes", "Personality traits"]);
});

test("phone: each section tab highlights its own section", async ({ browser }) => {
  const page = await (await browser.newContext({ ...PHONE, viewport: { width: 390, height: 900 } })).newPage();
  const id = await startHero(page);
  await go(page, `#/sheet/${id}`);
  const nav = page.locator(".cf-qnav");
  for (const name of ["Skills", "Combat", "Spells", "Features", "Gear", "Notes", "Story", "Stats"]) {
    await nav.getByRole("button", { name, exact: true }).click();
    await expect(nav.locator("button.on"), `after tapping ${name}`).toHaveText(name);
  }
  // Reading the spell list (its heading below the header) still counts as Spells.
  await page.locator("#sec-spells .slot-legend").evaluate((e) => e.scrollIntoView({ block: "center" }));
  await expect(nav.locator("button.on")).toHaveText("Spells");
});
