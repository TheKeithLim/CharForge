// Monster lore (party phase 5): descriptions from Open5e, the Forgotten Realms
// Wiki, Wikipedia and a free Commons picture, never stats. Every outside host
// is mocked here; nothing leaves the test machine.
import { test, expect } from "@playwright/test";
import { CHARS, storage, view } from "./helpers.mjs";
import { PGRST, DB, device, rpc, sql, uniq, cleanup, useProfile, profileId, heroesOf } from "./cloud/helpers.mjs";

// ---- Real-looking source text (written for these tests) ----
const FR_WIKITEXT = `{{Creature
| image        =
<gallery>
Monster_Manual_5e_-_Owlbear_-_p249.jpg|5e
</gallery>
| name         = Owlbear
| challenge5e  = 3
| refs5e       = <ref name="MM5e-p249">{{Cite book/Monster Manual 5th edition|249}}</ref>
| vision       = [[Darkvision]]
| height       = {{SI|8|ft}}
}}
An '''owlbear''' was a large [[magical beast|magical]] [[beast]] that looked like a cross between an [[owl]] and a [[bear]].<ref name="MM5e-p249" /> They were among the most feared predators of the wilderness.
{{TOC limit|3}}
==Description==
[[File:Owlbear sketch.jpg|thumb|right|An owlbear in the [[High Forest]].]]
Owlbears had the bodies of bears covered in a shaggy mix of fur and feathers, from yellowish brown to brownish black.<ref>{{Cite book|x}}</ref> An owlbear had an Armor Class of 13 and 59 hit points. Their heads were avian, with large round eyes rimmed in red.
==Behavior==
Owlbears were famously bad-tempered and attacked almost anything that moved. They screeched before a charge, a sound many travellers learned to fear.
==Abilities==
An owlbear had darkvision out to 60 feet and keen smell.
==Combat==
An owlbear attacked with its claws (2d8+5 slashing) and its beak, making a Multiattack each turn.
==Ecology==
Owlbears mated for life and raised their young in dens of bones and leaves. They hunted by day and by night.
===Habitats===
They lived in temperate forests, in caves and hollow trees near the edges of settled lands.
==Appendix==
===References===
{{refs}}
`;
const O5E = {
  count: 3,
  results: [
    { slug: "owlbear", name: "Owlbear", desc: "", document__title: "5e Core Rules", document__license_url: "http://open5e.com/legal", armor_class: 13, hit_points: 59 },
    {
      slug: "owlbear-tob",
      name: "Owlbear",
      document__title: "Tome of Feathered Beasts",
      document__license_url: "http://open5e.com/legal",
      armor_class: 13,
      hit_points: 59,
      challenge_rating: "3",
      desc:
        "_A great shaggy beast with the head of an owl lumbers out of the trees._  \n" +
        "**Feathered Terror.** Owlbears roam old forests, where woodcutters tell tales of their screeching calls. It has a challenge rating of 3 and a speed of 40 ft.  \n" +
        "***Keen Sight and Smell.*** The owlbear has advantage on Wisdom (Perception) checks that rely on sight or smell.  \n" +
        "1. Bite. Melee Weapon Attack: +7 to hit, reach 5 ft., one target. Hit: 10 (1d10 + 5) piercing damage.  \n" +
        "**Fierce Parents.** An owlbear defends its young to the death. STR 20 (+5), DEX 12 (+1).",
    },
    { slug: "dire-owlbear", name: "Dire Owlbear", desc: "", document__title: "Tome of Beasts 3", document__license_url: "http://open5e.com/legal" },
  ],
};
const WP = {
  batchcomplete: true,
  query: {
    pages: [
      {
        pageid: 1187224,
        title: "Owlbear",
        extract:
          "An owlbear is a fictional creature from the Dungeons & Dragons role-playing game, a cross between a bear and an owl. Gary Gygax created it for the 1975 Greyhawk supplement. In fifth edition it has 59 hit points and an Armor Class of 13.",
        pageprops: { page_image_free: "Owlbear_figure.jpg" },
      },
    ],
  },
};
const commons = (free) => ({
  query: {
    pages: [
      {
        title: "File:Owlbear_figure.jpg",
        imageinfo: [
          {
            url: "https://upload.wikimedia.org/wikipedia/commons/a/ab/Owlbear_figure.jpg",
            thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Owlbear_figure.jpg/360px-Owlbear_figure.jpg",
            descriptionurl: "https://commons.wikimedia.org/wiki/File:Owlbear_figure.jpg",
            extmetadata: free
              ? { LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: '<a href="//commons.wikimedia.org/wiki/User:Ann">Ann Example</a>' } }
              : { LicenseShortName: { value: "Fair use" }, NonFree: { value: "true" }, Artist: { value: "Wizards" } },
          },
        ],
      },
    ],
  },
});
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
// Mock every lore host on a browser context; counts requests per host.
// Commons search results: an unrelated file first, then a non-free match, then the free one.
const COMMONS_SEARCH = {
  query: {
    pages: [
      { title: "File:Owlbear figure painted.jpg", index: 3, imageinfo: [{ mime: "image/jpeg", url: "https://upload.wikimedia.org/wikipedia/commons/c/cd/Owlbear_figure_painted.jpg", thumburl: "https://upload.wikimedia.org/wikipedia/commons/thumb/c/cd/Owlbear_figure_painted.jpg/360px-Owlbear_figure_painted.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Owlbear_figure_painted.jpg", extmetadata: { LicenseShortName: { value: "CC BY 4.0" }, Artist: { value: "Bo Painter" } } }] },
      { title: "File:Great horned owl.jpg", index: 1, imageinfo: [{ mime: "image/jpeg", url: "https://upload.wikimedia.org/wikipedia/commons/a/aa/Great_horned_owl.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Great_horned_owl.jpg", extmetadata: { LicenseShortName: { value: "CC0" } } }] },
      { title: "File:Owlbear box art.jpg", index: 2, imageinfo: [{ mime: "image/jpeg", url: "https://upload.wikimedia.org/wikipedia/commons/b/bb/Owlbear_box_art.jpg", descriptionurl: "https://commons.wikimedia.org/wiki/File:Owlbear_box_art.jpg", extmetadata: { LicenseShortName: { value: "Fair use" }, NonFree: { value: "true" } } }] },
    ],
  },
};
async function mockLore(ctx, { free = true, fail = [], wpImage = true, search = true } = {}) {
  const hits = {};
  const json = (r, body) => r.fulfill({ contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  await ctx.route(/^https:\/\/(api\.open5e\.com|forgottenrealms\.fandom\.com|en\.wikipedia\.org|commons\.wikimedia\.org|upload\.wikimedia\.org)\//, (r) => {
    const host = new URL(r.request().url()).host;
    hits[host] = (hits[host] || 0) + 1;
    if (fail.includes(host)) return r.fulfill({ status: 503, body: "down" });
    if (host === "api.open5e.com") return json(r, O5E);
    if (host === "forgottenrealms.fandom.com")
      return json(r, { query: { pages: [{ title: "Owlbear", revisions: [{ slots: { main: { content: FR_WIKITEXT } } }] }] } });
    if (host === "en.wikipedia.org")
      return json(r, wpImage ? WP : { query: { pages: [{ ...WP.query.pages[0], pageprops: {} }] } });
    if (host === "commons.wikimedia.org")
      return new URL(r.request().url()).searchParams.get("generator") === "search"
        ? json(r, search ? COMMONS_SEARCH : { query: { pages: [] } })
        : json(r, commons(free));
    return r.fulfill({ contentType: "image/png", body: PNG });
  });
  return hits;
}
const STATS = /armor class|hit points|challenge|to hit|\d+d\d+|darkvision|multiattack|STR \d|\+\d|speed/i;

test.describe("lore text", () => {
  test("the stat filter keeps descriptions and drops every stat", async ({ page }) => {
    await page.goto("./");
    const r = await page.evaluate(([fr, o5e]) => {
      const L = window.cfLoreLib;
      return {
        fr: L.cfLoreFR(fr),
        o5e: L.cfLoreO5e(o5e.results, "owlbear"),
        block: L.cfLoreStrip(
          "Armor Class 13 (natural armor)\nHit Points 59 (7d10 + 21)\nSpeed 40 ft.\n\nSTR 20 (+5) DEX 12 (+1) CON 17 (+3)\n\nSkills Perception +3\n\nSenses darkvision 60 ft., passive Perception 13\n\nChallenge 3 (700 XP)\n\nMultiattack. The owlbear makes two attacks.",
        ),
        keep: L.cfLoreStrip("Owlbears stand 8 feet tall and weigh up to 1,500 pounds. They are found in old forests."),
        plain: L.cfWikiPlain("The [[High Forest|great forest]] and [[Neverwinter]]{{Cite|x}}<ref>y</ref> '''here'''."),
        free: [
          L.cfLoreFree({ LicenseShortName: { value: "CC BY-SA 4.0" }, Artist: { value: "<b>Ann</b>" } }),
          L.cfLoreFree({ LicenseShortName: { value: "Public domain" } }),
          L.cfLoreFree({ LicenseShortName: { value: "Fair use" }, NonFree: { value: "true" } }),
          L.cfLoreFree({ LicenseShortName: { value: "All rights reserved" } }),
        ],
      };
    }, [FR_WIKITEXT, O5E]);
    // Forgotten Realms Wiki: lead, Description, Behavior, Ecology, Habitats; no infobox, Abilities or Combat.
    expect(r.fr).toContain("cross between an owl and a bear");
    expect(r.fr).toContain("shaggy mix of fur and feathers");
    expect(r.fr).toContain("Their heads were avian");
    expect(r.fr).toContain("bad-tempered");
    expect(r.fr).toContain("mated for life");
    expect(r.fr).toContain("temperate forests");
    expect(r.fr).not.toMatch(STATS);
    expect(r.fr).not.toMatch(/\{\{|\}\}|\[\[|<ref|File:|'''/);
    expect(r.fr.length).toBeLessThanOrEqual(1200);
    // Open5e: the entry with a description, its book named; trait and numbered action gone.
    expect(r.o5e).toMatchObject({ src: "o5e", book: "Tome of Feathered Beasts", lic: "OGL 1.0a", url: "https://open5e.com/monsters/owlbear-tob" });
    expect(r.o5e.text).toContain("A great shaggy beast with the head of an owl");
    expect(r.o5e.text).toContain("Feathered Terror. Owlbears roam old forests");
    expect(r.o5e.text).toContain("An owlbear defends its young to the death.");
    expect(r.o5e.text).not.toMatch(STATS);
    expect(r.o5e.text).not.toMatch(/Keen Sight|Bite|\*\*|_/);
    // A stat block alone leaves nothing; heights and weights are appearance, and stay.
    expect(r.block).toBe("");
    expect(r.keep).toBe("Owlbears stand 8 feet tall and weigh up to 1,500 pounds. They are found in old forests.");
    expect(r.plain).toBe("The great forest and Neverwinter here.");
    expect(r.free).toEqual([{ lic: "CC BY-SA 4.0", author: "Ann" }, { lic: "Public domain", author: "Unknown author" }, null, null]);
  });
});

// ---- With a party (the local Supabase stand-in) ----
test.describe("lore in the party", () => {
  test.skip(!PGRST || !DB, "needs the local Supabase stand-in (CF_PGRST, CF_DB_URL, CF_JWT_SECRET)");
  test.describe.configure({ timeout: 120_000 });
  const parties = [];
  test.afterEach(() => {
    parties.length && sql(`delete from cf_parties where name in (${parties.splice(0).map((n) => `'${n}'`).join(",")})`);
    cleanup();
  });
  const poll = (f, timeout = 20_000) => expect.poll(f, { timeout, intervals: [200, 400, 800] });
  const wake = (page) => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const PC = { viewport: { width: 1280, height: 900 } };
  async function heroOn(browser, base, starter, name, mock) {
    const prof = uniq(base);
    const page = await device(browser, PC);
    const hits = await mockLore(page.context(), mock);
    await useProfile(page, prof);
    await page.goto("./");
    await page.locator(".cf-starter", { hasText: starter }).click();
    await page.waitForURL(/#\/build\//);
    const id = (await storage(page, CHARS)).find((c) => !c.name).id;
    await page.goto(`./#/build/${id}/details`);
    await page.getByLabel(/Character name/).fill(name);
    await poll(() => heroesOf(prof).map((h) => h.name)).toEqual([name]);
    await page.goto(`./#/sheet/${id}`);
    return { page, prof, id, hits };
  }
  async function party(a, ...others) {
    const name = `T-P5-${Math.random().toString(36).slice(2, 7)}`;
    parties.push(name);
    const p = (await rpc("cf_party_create", { p_profile: profileId(a.prof), p_hero: a.id, p_name: name })).body;
    for (const o of others) await rpc("cf_party_add", { p_profile: profileId(a.prof), p_party: p.id, p_hero: o.id });
    for (const x of [a, ...others]) await wake(x.page);
    await a.page.waitForTimeout(1000);
    return p;
  }
  const dlg = (page) => page.getByRole("dialog", { name: "Monster lore" });

  test("/lore shows descriptions with sources, licences and a free picture's credit, no stats; cached; Report this hides an entry", async ({ browser }) => {
    const a = await heroOn(browser, "l-a", "Life Cleric", "Mira");
    const b = await heroOn(browser, "l-b", "Champion Fighter", "Bors");
    await party(a, b);
    await a.page.reload();
    await expect(a.page.getByRole("list", { name: "Allies (most hurt first)" })).toBeVisible({ timeout: 15_000 });
    await a.page.locator("body").press("/");
    const box = a.page.getByRole("dialog", { name: "Command" }).getByRole("textbox", { name: "Command" });
    await box.fill("/lore owlbear");
    await box.press("Enter");
    const d = dlg(a.page);
    await expect(d.getByRole("heading", { name: "Owlbear" })).toBeVisible();
    await expect(d.getByRole("region", { name: "From Tome of Feathered Beasts" })).toContainText("Owlbears roam old forests");
    await expect(d.getByRole("region", { name: "From Tome of Feathered Beasts" })).toContainText("Tome of Feathered Beasts (Open5e) · OGL 1.0a");
    await expect(d.getByRole("region", { name: "From Forgotten Realms Wiki" })).toContainText("CC BY-SA 3.0");
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toContainText("Gary Gygax created it");
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toContainText("CC BY-SA 4.0");
    await expect(d.getByRole("region", { name: "From Wikipedia" })).not.toContainText("hit points");
    expect(await d.innerText()).not.toMatch(/armor class|hit points|challenge rating|to hit|\d+d\d+|multiattack/i);
    await expect(d.getByRole("img", { name: "Owlbear" })).toHaveAttribute("src", /^https:\/\/upload\.wikimedia\.org\/.*360px-Owlbear_figure\.jpg$/);
    await expect(d.locator("figcaption")).toContainText("Picture: Ann Example, CC BY-SA 4.0, via Wikimedia Commons");
    await expect(d.getByRole("link", { name: "See images on the web" })).toHaveAttribute("href", /duckduckgo\.com.*Owlbear/);
    await expect(d.getByRole("link", { name: "Forgotten Realms Wiki" })).toHaveAttribute("href", "https://forgottenrealms.fandom.com/wiki/Owlbear");
    // Only Mira sees it: nothing in the party log.
    expect(sql(`select count(*) from cf_events where kind = 'lore'`)).toBe("0");
    // Cached: a second look makes no requests.
    const before = JSON.stringify(a.hits);
    await d.getByRole("button", { name: "Look up" }).click();
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toBeVisible();
    expect(JSON.stringify(a.hits)).toBe(before);
    // Report this: gone, and stays gone on this device.
    await d.getByRole("region", { name: "From Wikipedia" }).getByRole("button", { name: "Report this" }).click();
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toHaveCount(0);
    await d.getByRole("button", { name: "Look up" }).click();
    await expect(d.getByRole("region", { name: "From Forgotten Realms Wiki" })).toBeVisible();
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toHaveCount(0);
  });

  test("no picture unless its licence is free; a source that's down is left out", async ({ browser }) => {
    const a = await heroOn(browser, "ln-a", "Life Cleric", "Mira", { free: !1, search: !1, fail: ["api.open5e.com"] });
    const b = await heroOn(browser, "ln-b", "Champion Fighter", "Bors");
    await party(a, b);
    await view(a.page, "Story");
    await a.page.getByRole("button", { name: "Lore…" }).click();
    const d = dlg(a.page);
    await d.getByLabel("Monster").fill("owlbear");
    await d.getByRole("button", { name: "Look up" }).click();
    await expect(d.getByRole("region", { name: "From Forgotten Realms Wiki" })).toBeVisible();
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toBeVisible();
    await expect(d.getByRole("region", { name: /Open5e|Feathered/ })).toHaveCount(0);
    await expect(d.getByRole("img")).toHaveCount(0);
    expect(a.hits["upload.wikimedia.org"] || 0).toBe(0);
  });

  test("with no picture on the Wikipedia article, Commons is searched by name: the first free file named after it, marked as found by name", async ({ browser }) => {
    const a = await heroOn(browser, "lc-a", "Life Cleric", "Mira", { wpImage: !1 });
    const b = await heroOn(browser, "lc-b", "Champion Fighter", "Bors");
    await party(a, b);
    await view(a.page, "Story");
    await a.page.getByRole("button", { name: "Lore…" }).click();
    const d = dlg(a.page);
    await d.getByLabel("Monster").fill("owlbear");
    await d.getByRole("button", { name: "Look up" }).click();
    await expect(d.getByRole("img", { name: "Owlbear" })).toHaveAttribute("src", /360px-Owlbear_figure_painted\.jpg$/);
    await expect(d.locator("figcaption")).toContainText("Picture: Bo Painter, CC BY 4.0, via Wikimedia Commons. Found by name, so it may not show this exact creature.");
    // Shared, it keeps the same picture.
    await d.getByRole("button", { name: "Share to party" }).click();
    await expect(d.getByRole("status")).toContainText("Shared to your party's log.");
    expect(JSON.parse(sql(`select payload->'image' from cf_events where kind = 'lore'`))).toMatchObject({ author: "Bo Painter", lic: "CC BY 4.0", page: "https://commons.wikimedia.org/wiki/File:Owlbear_figure_painted.jpg" });
  });

  test("no free picture named after it: none shown", async ({ browser }) => {
    const a = await heroOn(browser, "lx-a", "Life Cleric", "Mira", { wpImage: !1, search: !1 });
    const b = await heroOn(browser, "lx-b", "Champion Fighter", "Bors");
    await party(a, b);
    await view(a.page, "Story");
    await a.page.getByRole("button", { name: "Lore…" }).click();
    const d = dlg(a.page);
    await d.getByLabel("Monster").fill("owlbear");
    await d.getByRole("button", { name: "Look up" }).click();
    await expect(d.getByRole("region", { name: "From Wikipedia" })).toBeVisible();
    await expect(d.getByRole("img")).toHaveCount(0);
    await expect(d.getByRole("link", { name: "See images on the web" })).toBeVisible();
  });

  test("Share to party posts it to the log for everyone; Report this hides it for the party; the server refuses stats and other image hosts", async ({ browser }) => {
    const a = await heroOn(browser, "ls-a", "Life Cleric", "Mira");
    const b = await heroOn(browser, "ls-b", "Champion Fighter", "Bors");
    await party(a, b);
    await view(a.page, "Story");
    await a.page.getByRole("button", { name: "Lore…" }).click();
    const d = dlg(a.page);
    await d.getByLabel("Monster").fill("owlbear");
    await d.getByRole("button", { name: "Look up" }).click();
    await d.getByRole("button", { name: "Share to party" }).click();
    await expect(d.getByRole("status")).toContainText("Shared to your party's log.");
    const ev = JSON.parse(sql(`select json_build_object('n', count(*), 'p', max(payload::text)) from cf_events where kind = 'lore'`));
    expect(ev.n).toBe(1);
    const pl = JSON.parse(ev.p);
    expect(pl.name).toBe("Owlbear");
    expect(pl.text.length).toBeLessThanOrEqual(700);
    expect(pl.text).not.toMatch(STATS);
    expect(pl.sources.map((x) => x.lic)).toEqual(["OGL 1.0a", "CC BY-SA 3.0", "CC BY-SA 4.0"]);
    expect(pl.image).toEqual({
      url: "https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/Owlbear_figure.jpg/360px-Owlbear_figure.jpg",
      page: "https://commons.wikimedia.org/wiki/File:Owlbear_figure.jpg",
      author: "Ann Example",
      lic: "CC BY-SA 4.0",
    });
    // Bors reads it in his party log.
    await view(b.page, "Story");
    const log = b.page.getByRole("list", { name: "Party log" });
    await poll(async () => (await wake(b.page), log.innerText())).toContain("Mira shared lore: Owlbear.");
    await log.getByRole("button", { name: "Read it" }).click();
    await expect(log).toContainText("A great shaggy beast with the head of an owl");
    await expect(log).toContainText("Gary Gygax created it");
    await expect(log.getByRole("img", { name: "Owlbear" })).toBeVisible();
    await expect(log).toContainText("Picture: Ann Example, CC BY-SA 4.0");
    // Bors reports it: hidden for both.
    b.page.once("dialog", (x) => x.accept());
    await log.getByRole("button", { name: "Report this" }).click();
    await expect(log).toContainText("Lore on Owlbear was hidden (reported by Bors).");
    await expect(log).not.toContainText("great shaggy beast");
    expect(JSON.parse(sql(`select payload::text from cf_events where kind = 'lore'`))).toEqual({ name: "Owlbear", hidden: true, by: "Bors" });
    await poll(async () => (await wake(a.page), a.page.getByRole("list", { name: "Party log" }).innerText())).toContain("was hidden (reported by Bors)");
    // The server's own checks.
    const share = (p) => rpc("cf_lore_share", { p_profile: profileId(a.prof), p_hero: a.id, p_payload: p });
    const ok = { name: "Owlbear", text: "A shaggy beast with an owl's head.", sources: [{ name: "Wikipedia", url: "https://en.wikipedia.org/wiki/Owlbear", lic: "CC BY-SA 4.0" }] };
    expect((await share({ ...ok, text: "It has 59 hit points and Armor Class 13." })).body?.message).toBe("cf:stats");
    expect((await share({ ...ok, text: "Bite: +7 to hit, 1d10 + 5." })).body?.message).toBe("cf:stats");
    expect((await share({ ...ok, image: { url: "https://example.com/x.jpg", page: "https://commons.wikimedia.org/wiki/File:X", author: "A", lic: "CC0" } })).body?.message).toBe("cf:bad-payload");
    expect((await share({ ...ok, sources: [{ name: "Elsewhere", url: "https://example.com/owlbear", lic: "?" }] })).body?.message).toBe("cf:bad-payload");
    expect((await share({ ...ok, text: "x".repeat(701) })).body?.message).toBe("cf:bad-payload");
    expect((await share({ ...ok, sources: [] })).body?.message).toBe("cf:bad-payload");
    expect(typeof (await share(ok)).body).toBe("number");
    // Someone outside the party can't hide it.
    const out = await rpc("cf_lore_hide", { p_profile: profileId(b.prof), p_hero: a.id, p_event: 1 });
    expect(out.body?.message).toMatch(/cf:not-yours|cf:no-hero/);
  });
});
