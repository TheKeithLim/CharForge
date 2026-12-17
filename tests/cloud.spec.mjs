import { test, expect } from "@playwright/test";
import { CHARS, storage } from "./helpers.mjs";
import { PGRST, DB, device, joinAs, newGroup, rpc, sql, heroesOnServer, offline } from "./cloud/helpers.mjs";

test.skip(!PGRST || !DB, "needs the local Supabase stand-in (CF_PGRST and CF_DB_URL)");
test.describe.configure({ timeout: 90_000 });

const poll = (f) => expect.poll(f, { timeout: 20_000, intervals: [250, 500, 1000] });
const starter = async (page, name) => {
  await page.goto("./");
  await page.locator(".cf-starter", { hasText: name }).click();
  await page.waitForURL(/#\/build\//);
};
const rename = async (page, name) => {
  const id = (await storage(page, CHARS)).find((c) => !c.name)?.id;
  await page.goto(`./#/build/${id}/details`);
  await page.getByLabel(/Character name/).fill(name);
  return id;
};

test("a hero made on one device shows up on another, under its player", async ({ browser }) => {
  const code = newGroup();
  const a = await device(browser);
  await joinAs(a, code, "Ana");
  await starter(a, "Life Cleric");
  const id = await rename(a, "Mirela");
  await poll(() => heroesOnServer(code).map((h) => h.name)).toEqual(["Mirela"]);

  const b = await device(browser);
  await joinAs(b, code, "Ana"); // same player, second device: picks the existing name
  await b.goto("./");
  await expect(b.locator(".cf-owner-h")).toHaveText(["Your heroes (Ana)"]);
  await expect(b.locator(".char-card")).toHaveCount(1);
  await expect(b.locator(".char-card strong")).toHaveText("Mirela");

  // An edit on the second device reaches the first.
  await b.goto(`./#/build/${id}/details`);
  await b.getByLabel(/Character name/).fill("Mirela the Bright");
  await poll(() => heroesOnServer(code)[0].name).toBe("Mirela the Bright");
  await a.goto("./");
  await poll(async () => (await storage(a, CHARS)).find((c) => c.id === id)?.name).toBe("Mirela the Bright");

  // Someone else in the group sees it under Ana's name.
  const c = await device(browser);
  await joinAs(c, code, "Bo");
  await c.goto("./");
  await expect(c.locator(".cf-owner-h")).toHaveText(["Ana's heroes"]);
  await expect(c.locator(".char-card strong")).toHaveText("Mirela the Bright");
});

test("heroes already on a device are uploaded when it joins, portraits once", async ({ browser }) => {
  const code = newGroup();
  const a = await device(browser);
  await starter(a, "Thief Rogue");
  const pic = "data:image/png;base64," + "iVBORw0KGgo".padEnd(4000, "A");
  await a.evaluate(
    ([k, pic]) => {
      const cs = JSON.parse(localStorage.getItem(k));
      ((cs[0].name = "Pip"), (cs[0].details.portrait = pic));
      localStorage.setItem(k, JSON.stringify(cs));
    },
    [CHARS, pic],
  );
  await a.reload();
  await joinAs(a, code, "Cas");
  await poll(() => heroesOnServer(code).map((h) => h.name)).toEqual(["Pip"]);
  const gid = `encode(sha256(convert_to('${code}', 'UTF8')), 'hex')`;
  expect(sql(`select count(*) from cf_portraits where group_id = ${gid}`)).toBe("1");
  expect(sql(`select data->'details'->>'portrait' like 'cfimg:%' from cf_heroes where group_id = ${gid}`)).toBe("t");
  expect((await storage(a, CHARS))[0].owner).toBeTruthy();

  const b = await device(browser);
  await joinAs(b, code, "Dee");
  await b.goto("./");
  await poll(async () => (await storage(b, CHARS))[0]?.details.portrait).toBe(pic);
});

test("edits that clash are kept in the history, and old copies can be restored", async ({ browser }) => {
  const code = newGroup();
  const a = await device(browser);
  await joinAs(a, code, "Ana");
  await starter(a, "Champion Fighter");
  const id = await rename(a, "Brann");
  await poll(() => heroesOnServer(code)[0]?.rev).toBe(1);

  const b = await device(browser);
  await joinAs(b, code, "Bo");
  await b.goto("./");
  await expect(b.locator(".char-card strong")).toHaveText("Brann");

  // A goes offline and edits; meanwhile B renames it and syncs.
  await offline(a, true);
  await a.goto(`./#/build/${id}/details`);
  await a.getByLabel(/Character name/).fill("Brann (A's edit)");
  await b.goto(`./#/build/${id}/details`);
  await b.getByLabel(/Character name/).fill("Brann (B's edit)");
  await poll(() => heroesOnServer(code)[0].name).toBe("Brann (B's edit)");
  await offline(a, false);
  await a.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

  await expect(a.locator(".cf-sync-notes")).toContainText("changed on another device at the same time");
  await poll(async () => (await storage(a, CHARS))[0].name).toBe("Brann (B's edit)");

  // A's clashing copy is in the history; restoring it makes it current everywhere.
  await a.goto("./");
  await a.getByRole("button", { name: /More for/ }).click();
  await a.getByRole("menuitem", { name: "History…" }).click();
  const dlg = a.getByRole("dialog", { name: /History/ });
  const row = dlg.locator("li", { hasText: "clashed with another device" });
  await expect(row).toContainText("Brann (A's edit)");
  a.once("dialog", (d) => d.accept());
  await row.getByRole("button", { name: "Restore" }).click();
  await expect(dlg).toBeHidden();
  await poll(() => heroesOnServer(code)[0].name).toBe("Brann (A's edit)");
  // The version it replaced was kept.
  await a.getByRole("button", { name: /More for/ }).click();
  await a.getByRole("menuitem", { name: "History…" }).click();
  await expect(dlg.locator("li", { hasText: "just before a restore" })).toContainText("Brann (B's edit)");
});

test("a deleted hero disappears everywhere and can be brought back", async ({ browser }) => {
  const code = newGroup();
  const a = await device(browser);
  await joinAs(a, code, "Ana");
  await starter(a, "Evocation Wizard");
  await rename(a, "Quill");
  await poll(() => heroesOnServer(code).length).toBe(1);
  const b = await device(browser);
  await joinAs(b, code, "Bo");
  await b.goto("./");
  await expect(b.locator(".char-card strong")).toHaveText("Quill");

  await a.goto("./");
  a.once("dialog", (d) => {
    expect(d.message()).toContain("for everyone in your group");
    d.accept();
  });
  await a.getByRole("button", { name: /More for/ }).click();
  await a.getByRole("menuitem", { name: "Delete…" }).click();
  await poll(() => heroesOnServer(code)[0].deleted).toBe(true);
  await b.reload();
  await poll(async () => (await storage(b, CHARS)).length).toBe(0);

  await b.goto("./#/sync");
  await b.locator(".cf-sync-dead li", { hasText: "Quill" }).getByRole("button", { name: "History & restore" }).click();
  b.once("dialog", (d) => d.accept());
  await b.getByRole("dialog", { name: /History/ }).locator("li", { hasText: "just before it was deleted" }).getByRole("button", { name: "Restore" }).click();
  await poll(() => heroesOnServer(code)[0]).toMatchObject({ name: "Quill", deleted: false });
  await a.reload();
  await poll(async () => (await storage(a, CHARS)).map((c) => c.name)).toEqual(["Quill"]);
});

test("the website's key can't read tables, start groups or guess codes", async ({ browser }) => {
  for (const t of ["cf_groups", "cf_heroes", "cf_versions", "cf_profiles", "cf_portraits"]) {
    const r = await fetch(`${PGRST}/${t}`);
    expect(r.status, t).toBe(401);
  }
  expect((await rpc("cf_new_group", {})).status).toBe(401);
  expect((await rpc("cf_prune", {})).status).toBe(401);
  expect((await rpc("cf_pull", { p_code: "made-up-code-123" })).body.message).toBe("cf:no-group");
  expect((await rpc("cf_save", { p_code: "made-up-code-123", p_id: "x", p_base_rev: 0, p_data: {} })).body.message).toBe("cf:no-group");

  const p = await device(browser);
  await p.goto("./#/sync");
  await p.getByLabel("Group code or invite link").fill("wxyz-wxyz-wxyz-wxyz");
  await p.getByRole("button", { name: "Join group" }).click();
  await expect(p.getByRole("alert")).toContainText("No group has that code");
});
