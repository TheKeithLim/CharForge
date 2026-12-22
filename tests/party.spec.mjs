// Party panel, phase 1: start a party, pick it from the list on another device and join,
// see the same members and log on both, leave. Runs against the same local
// Supabase stand-in as cloud.spec.mjs (skipped without it).
import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { CHARS, storage, view } from "./helpers.mjs";
import { PGRST, DB, device, rpc, sql, offline, uniq, cleanup, useProfile, profileId, heroesOf } from "./cloud/helpers.mjs";

test.skip(!PGRST || !DB, "needs the local Supabase stand-in (CF_PGRST, CF_DB_URL, CF_JWT_SECRET)");
test.describe.configure({ timeout: 90_000 });
const parties = [];
test.afterEach(() => {
  parties.length && sql(`delete from cf_parties where name in (${parties.splice(0).map((n) => `'${n}'`).join(",")})`);
  cleanup();
});

const poll = (f) => expect.poll(f, { timeout: 20_000, intervals: [250, 500, 1000] });
const wake = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

// A device using a new profile, with one hero of that name synced online, on its Story view.
async function heroOn(browser, base, heroName) {
  const prof = uniq(base);
  const page = await device(browser, { viewport: { width: 1280, height: 900 } });
  await useProfile(page, prof);
  await page.goto("./");
  await page.locator(".cf-starter", { hasText: "Champion Fighter" }).click();
  await page.waitForURL(/#\/build\//);
  const id = (await storage(page, CHARS)).find((c) => !c.name).id;
  await page.goto(`./#/build/${id}/details`);
  await page.getByLabel(/Character name/).fill(heroName);
  await poll(() => heroesOf(prof).map((h) => h.name)).toEqual([heroName]);
  await page.goto(`./#/sheet/${id}`);
  await view(page, "Story");
  return { page, prof, id, panel: page.locator("#sec-party") };
}

test("start a party, pick it from the list on another device and join, both see the same members and log, then leave", async ({ browser }) => {
  const a = await heroOn(browser, "pa", "Aria");
  await expect(a.panel.getByText("Aria isn't in a party.")).toBeVisible();
  // The Party quick link leads to the panel.
  await expect(a.page.locator(".cf-jump").getByRole("button", { name: "Party" })).toBeVisible();

  const pname = `T-Lanterns-${Math.random().toString(36).slice(2, 6)}`;
  parties.push(pname);
  await a.panel.getByLabel("Start a party").fill(pname);
  await a.panel.getByRole("button", { name: "Start party" }).click();
  await expect(a.panel.getByRole("heading", { name: `Party: ${pname}` })).toBeVisible();
  await expect(a.panel).toContainText("1 of 8 heroes");
  const pid = sql(`select id from cf_parties where name = '${pname}'`);
  await expect(a.panel.getByRole("list", { name: "Party members" }).getByRole("listitem")).toHaveText([/Aria.*\(you\)/]);
  await expect(a.panel.getByRole("list", { name: "Party log" })).toContainText(`Aria started the party “${pname}”.`);

  // Another device, another profile: the party is in the list, with its size; pick it and join.
  const b = await heroOn(browser, "pb", "Bors");
  const pickList = b.panel.getByLabel("Join a party");
  await expect(b.panel.getByRole("button", { name: "Join", exact: true })).toBeDisabled();
  await expect(pickList.locator("option", { hasText: pname })).toHaveText(`${pname} (1 hero)`);
  await pickList.selectOption({ label: `${pname} (1 hero)` });
  await b.panel.getByRole("button", { name: "Join", exact: true }).click();
  await expect(b.panel.getByRole("heading", { name: `Party: ${pname}` })).toBeVisible();

  // Both devices show the same party, members and log (A picks it up on the sync loop).
  const members = [/Aria/, /Bors/];
  await expect(b.panel.getByRole("list", { name: "Party members" }).getByRole("listitem")).toHaveText(members);
  await expect(b.panel.getByRole("list", { name: "Party members" })).toContainText(`(${a.prof})`);
  await poll(async () => (await wake(a.page), await a.panel.getByRole("list", { name: "Party members" }).getByRole("listitem").count())).toBe(2);
  const logOf = (p) => p.panel.getByRole("list", { name: "Party log" }).getByRole("listitem").allTextContents();
  const lines = (xs) => xs.map((x) => x.replace(/^\S+( [AP]M)?\s/, ""));
  expect(lines(await logOf(a))).toEqual(lines(await logOf(b)));
  expect(lines(await logOf(b))).toEqual(["Bors joined the party.", `Aria started the party “${pname}”.`]);

  // Bors leaves: B is back to the start/join forms, A sees it in the log.
  b.page.once("dialog", (d) => d.accept());
  await b.panel.getByRole("button", { name: "Leave party" }).click();
  await expect(b.panel.getByText("Bors isn't in a party.")).toBeVisible();
  await a.panel.getByRole("button", { name: "Refresh" }).click();
  await expect(a.panel.getByRole("list", { name: "Party members" }).getByRole("listitem")).toHaveText([/Aria/]);
  await expect(a.panel.getByRole("list", { name: "Party log" }).getByRole("listitem").first()).toContainText("Bors left the party.");
  expect(sql(`select count(*) from cf_party_members m join cf_parties p on p.id = m.party_id where p.name = '${pname}'`)).toBe("1");

  // B's list shows the party again, now with 1 hero.
  await expect(b.panel.getByLabel("Join a party").locator("option", { hasText: pname })).toHaveText(`${pname} (1 hero)`);

  // The last one out closes the party: it leaves the list, and can't be joined.
  a.page.once("dialog", (d) => d.accept());
  await a.panel.getByRole("button", { name: "Leave party" }).click();
  await expect(a.panel.getByText("Aria isn't in a party.")).toBeVisible();
  expect(sql(`select deleted_at is not null from cf_parties where name = '${pname}'`)).toBe("t");
  expect((await rpc("cf_party_list", {})).body.map((x) => x.name)).not.toContain(pname);
  await expect(a.panel.getByLabel("Join a party").locator("option", { hasText: pname })).toHaveCount(0);
  const r = await rpc("cf_party_join", { p_profile: profileId(b.prof), p_hero: b.id, p_party: pid });
  expect(r.body.message).toBe("cf:no-party");
});

test("the party stays on screen offline, from the copy saved on this device", async ({ browser }) => {
  const a = await heroOn(browser, "po", "Odo");
  const pname = `T-Off-${Math.random().toString(36).slice(2, 6)}`;
  parties.push(pname);
  await a.panel.getByLabel("Start a party").fill(pname);
  await a.panel.getByRole("button", { name: "Start party" }).click();
  await expect(a.panel.getByRole("heading", { name: `Party: ${pname}` })).toBeVisible();
  // The party is saved with the sync state, so a reload offline still has it.
  expect(await a.page.evaluate((id) => JSON.parse(localStorage.getItem("cf.cloud.v2")).party[id].p.name, a.id)).toBe(pname);
  await offline(a.page, true);
  await view(a.page, "Turn");
  await view(a.page, "Story");
  await expect(a.panel.getByRole("heading", { name: `Party: ${pname}` })).toBeVisible();
  await expect(a.panel.getByRole("list", { name: "Party log" })).toContainText("Odo started the party");
  await a.panel.getByRole("button", { name: "Refresh" }).click();
  await expect(a.panel.getByRole("alert")).toHaveText(/Offline/);
  await offline(a.page, false);
});

test("without a profile the panel says how to start; a party needs your own hero", async ({ browser }) => {
  const page = await device(browser, { viewport: { width: 1280, height: 900 } });
  await page.goto("./");
  await page.locator(".cf-starter", { hasText: "Champion Fighter" }).click();
  await page.waitForURL(/#\/build\//);
  const id = (await storage(page, CHARS))[0].id;
  await page.goto(`./#/sheet/${id}`);
  await view(page, "Story");
  await expect(page.locator("#sec-party")).toContainText("Pick a profile");

  // The server checks the profile owns the hero, on create, join and leave.
  const ana = uniq("pq"),
    bo = uniq("pr");
  const A = (await rpc("cf_add_profile", { p_name: ana })).body.id,
    B = (await rpc("cf_add_profile", { p_name: bo })).body.id;
  await rpc("cf_save", { p_profile: A, p_id: "t-party-a", p_base_rev: 0, p_data: { name: "A" } });
  await rpc("cf_save", { p_profile: B, p_id: "t-party-b", p_base_rev: 0, p_data: { name: "B" } });
  const pname = `T-Own-${Math.random().toString(36).slice(2, 6)}`;
  parties.push(pname);
  expect((await rpc("cf_party_create", { p_profile: B, p_hero: "t-party-a", p_name: pname })).body.message).toBe("cf:no-hero");
  const p = (await rpc("cf_party_create", { p_profile: A, p_hero: "t-party-a", p_name: pname })).body;
  expect((await rpc("cf_party_join", { p_profile: A, p_hero: "t-party-b", p_party: p.id })).body.message).toBe("cf:no-hero");
  expect((await rpc("cf_party_create", { p_profile: A, p_hero: "t-party-a", p_name: "Two" })).body.message).toBe("cf:in-party");
  // Open party names are unique (case aside), so the list can't show two the same.
  expect((await rpc("cf_party_create", { p_profile: B, p_hero: "t-party-b", p_name: pname.toUpperCase() })).body.message).toBe("cf:party-name-taken");
  expect((await rpc("cf_party_join", { p_profile: B, p_hero: "t-party-b", p_party: p.id })).status).toBe(200);
  expect((await rpc("cf_party_list", {})).body.find((x) => x.id === p.id)).toEqual({ id: p.id, name: pname, members: 2 });
  expect((await rpc("cf_party_leave", { p_profile: A, p_hero: "t-party-b" })).body.message).toBe("cf:no-hero");
  // Another party's members can't read this party's log.
  expect((await rpc("cf_party_log", { p_profile: B, p_hero: "t-party-b", p_after: 0 })).body.map((e) => e.kind)).toEqual(["created", "joined"]);
});

test("party tables are closed to the website's key; parties, members and log lines are capped", async () => {
  for (const t of ["cf_parties", "cf_party_members", "cf_events"]) expect((await fetch(`${PGRST}/${t}`)).status, t).toBe(401);
  for (const f of ["cf_event", "cf_party_json", "cf_own_hero"]) expect((await rpc(f, {})).status, f).not.toBe(200);
  // In a transaction that's rolled back, so other tests don't see it.
  const out = execFileSync("psql", [DB, "-v", "ON_ERROR_STOP=1", "-tAq"], {
    input: `begin;
      delete from cf_events; delete from cf_parties;
      create temp table refused (n int, msg text);
      insert into cf_profiles (id, name) values ('00000000-0000-0000-0000-0000000000c1', 'T-cap-party');
      insert into cf_heroes (id, profile_id, data) select 't-cap-h' || i, '00000000-0000-0000-0000-0000000000c1', '{}' from generate_series(1, 10) i;
      select cf_party_create('00000000-0000-0000-0000-0000000000c1', 't-cap-h1', 'Cap')->>'id' as pid \\gset
      select count(cf_party_join('00000000-0000-0000-0000-0000000000c1', 't-cap-h' || i, :'pid')) from generate_series(2, 8) i;
      do $$ begin perform cf_party_join('00000000-0000-0000-0000-0000000000c1', 't-cap-h9', (select id from cf_parties where name = 'Cap'));
        exception when others then insert into refused values (1, sqlerrm); end $$;
      -- Fill the party's log to its daily cap: leaving still works, without a line.
      insert into cf_events (party_id, kind) select id, 'note' from cf_parties, generate_series(1, 92);
      select cf_party_leave('00000000-0000-0000-0000-0000000000c1', 't-cap-h8'), (select count(*) from cf_events);
      do $$ begin insert into cf_events (party_id, kind, payload) select id, 'note', jsonb_build_object('x', repeat('a', 9000)) from cf_parties;
        exception when others then insert into refused values (2, split_part(sqlerrm, '"', 4)); end $$;
      insert into cf_parties (name) select 'f' || i from generate_series(2, 20) i;
      do $$ begin perform cf_party_create('00000000-0000-0000-0000-0000000000c1', 't-cap-h10', 'One too many');
        exception when others then insert into refused values (3, sqlerrm); end $$;
      -- Old log lines and long-closed parties go in the nightly prune.
      update cf_events set created_at = now() - interval '31 days';
      update cf_parties set deleted_at = now() - interval '31 days' where name like 'f%';
      select string_agg(msg, ',' order by n) from refused;
      select cf_prune();
      select (select count(*) from cf_events), (select count(*) from cf_parties);
      rollback;`,
    encoding: "utf8",
  });
  expect(out.trim().split("\n").filter(Boolean)).toEqual(["7", "t|100", "cf:party-full,cf_events_payload_check,cf:full", "0|1"]);
});

test("the party log shows a steal only to the thief, and to the target only when caught", async () => {
  const out = execFileSync("psql", [DB, "-v", "ON_ERROR_STOP=1", "-tAq"], {
    input: `begin;
      insert into cf_profiles (id, name) values ('00000000-0000-0000-0000-0000000000d1', 'T-steal');
      insert into cf_heroes (id, profile_id, data) select 't-st-' || x, '00000000-0000-0000-0000-0000000000d1', '{}' from unnest(array['thief','mark','other']) x;
      select cf_party_create('00000000-0000-0000-0000-0000000000d1', 't-st-thief', 'Steal')->>'id' as pid \\gset
      select count(cf_party_join('00000000-0000-0000-0000-0000000000d1', 't-st-' || x, :'pid')) from unnest(array['mark','other']) x;
      insert into cf_events (party_id, from_hero, to_hero, kind, payload)
        select id, 't-st-thief', 't-st-mark', 'steal', '{"caught":false}'::jsonb from cf_parties where name = 'Steal'
        union all select id, 't-st-thief', 't-st-mark', 'steal', '{"caught":true}'::jsonb from cf_parties where name = 'Steal';
      select h, (select count(*) from json_array_elements(cf_party_log('00000000-0000-0000-0000-0000000000d1', h, 0)) e where e->>'kind' = 'steal')
        from unnest(array['t-st-thief','t-st-mark','t-st-other']) h;
      rollback;`,
    encoding: "utf8",
  });
  expect(out.trim().split("\n").filter(Boolean)).toEqual(["2", "t-st-thief|2", "t-st-mark|1", "t-st-other|0"]);
});
