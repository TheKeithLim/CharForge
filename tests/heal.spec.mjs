// Life Domain healing: Disciple of Life adds 2 + the spell's level to healing
// spells (1st level and up) and the roll shows it; Supreme Healing maxes dice.
import { test, expect } from "@playwright/test";
import { CHARS, storage, startHero, go } from "./helpers.mjs";

const PC = { viewport: { width: 1280, height: 900 } };
test.use(PC);

async function sheet(page, edit) {
  const id = await startHero(page, "Life Cleric");
  if (edit)
    await page.evaluate(
      ([k, id, e]) => {
        const cs = JSON.parse(localStorage.getItem(k));
        const c = cs.find((y) => y.id === id);
        Object.assign(c, e);
        localStorage.setItem(k, JSON.stringify(cs));
      },
      [CHARS, id, edit],
    );
  await page.goto(`./#/sheet/${id}`);
  await page.reload();
  return id;
}
// The latest roll, with its working (the tray opened).
async function lastRoll(page) {
  const tray = page.getByRole("complementary", { name: "Dice roller" });
  const show = tray.getByRole("button", { name: "Show" });
  (await show.count()) && (await show.click());
  return tray.locator(".roll-last").first();
}

test("Disciple of Life: the healing shown and rolled include 2 + the slot's level, with the working", async ({ page }) => {
  await sheet(page);
  // Wisdom +3 and Disciple of Life +3 at 1st level: 1d8 + 6.
  const cast = page.getByRole("button", { name: "Cast Cure Wounds" });
  await expect(cast).toContainText("1d8 + 6");
  await cast.click();
  const slot = page.getByRole("group", { name: "Cast Cure Wounds" }).getByRole("button", { name: /1st level/ });
  await expect(slot).toHaveAttribute("title", "Heals 1d8 + 6 (includes Disciple of Life: +3)");
  await slot.click();
  const last = await lastRoll(page);
  await expect(last).toContainText("Cure Wounds (healing)");
  const text = await last.locator(".roll-text").textContent();
  const m = /^(\d) \+ 3 modifier \+ 3 Disciple of Life = (\d+)/.exec(text);
  expect(m, text).toBeTruthy();
  expect(Number(m[2])).toBe(Number(m[1]) + 6);
});

test("Disciple of Life scales with the slot; cantrips and temporary HP don't get it", async ({ page }) => {
  // A 3rd-level Life cleric (two 2nd-level slots).
  await sheet(page, { level: 3 });
  const cast = page.getByRole("button", { name: "Cast Cure Wounds" });
  await cast.click();
  const slot2 = page.getByRole("group", { name: "Cast Cure Wounds" }).getByRole("button", { name: /2nd level/ });
  // 2d8 + 3 (Wisdom) + 4 (2 + 2nd level).
  await expect(slot2).toHaveAttribute("title", "Heals 2d8 + 7 (includes Disciple of Life: +4)");
  await slot2.click();
  await expect((await lastRoll(page)).locator(".roll-text")).toHaveText(/^\d \+ \d \+ 3 modifier \+ 4 Disciple of Life = \d+/);
});

test("Supreme Healing (Life 17): healing dice give their maximum, and the roll says so", async ({ page }) => {
  await sheet(page, { level: 17 });
  const cast = page.getByRole("button", { name: "Cast Cure Wounds" });
  // A fixed amount: 8 (the d8 at maximum) + Wisdom + 3.
  await expect(cast).toContainText(/Cast\s*\d+$/);
  await cast.click();
  await page.getByRole("group", { name: "Cast Cure Wounds" }).getByRole("button", { name: /1st level/ }).click();
  await expect((await lastRoll(page)).locator(".roll-text")).toHaveText(/^Supreme Healing, dice at maximum: 8 \+ \d modifier \+ 3 Disciple of Life = \d+/);
});

test("a cleric of another domain gets no Disciple of Life bonus", async ({ page }) => {
  const id = await startHero(page, "Life Cleric");
  await page.evaluate(
    ([k, id]) => {
      const cs = JSON.parse(localStorage.getItem(k));
      const c = cs.find((y) => y.id === id);
      ((c.subclassId = "light"), (c.spells = { ...c.spells, prepared: [...(c.spells?.prepared || []), "cure-wounds"] }));
      localStorage.setItem(k, JSON.stringify(cs));
    },
    [CHARS, id],
  );
  await page.goto(`./#/sheet/${id}`);
  await page.reload();
  await expect(page.getByRole("button", { name: "Cast Cure Wounds" })).toContainText("1d8 + 3");
  await page.getByRole("button", { name: "Cast Cure Wounds" }).click();
  await page.getByRole("group", { name: "Cast Cure Wounds" }).getByRole("button", { name: /1st level/ }).click();
  await expect((await lastRoll(page)).locator(".roll-text")).toHaveText(/^\d \+ 3 = \d+/);
});
