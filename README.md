# Character Forge

Build and play D&D 5e (2014) characters in the browser. Live at
https://thekeithlim.github.io/CharForge/

Characters are saved in the player's browser (localStorage). With [online
sync](#online-sync-supabase) set up, a group can also share them across
devices. The app works offline and can be installed to a phone's home screen.

## How it's published

GitHub Pages serves the repository root from `main`. There is **no build
step**: merging to `main` publishes the files as they are, usually within a
minute or two. Players who already have the app open see "A new version of
Character Forge is ready" with a Reload button.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page shell: meta tags, font preloads, and the three files below. |
| `app.js` | The app (React and all app code). |
| `app.css` | All styles. Later rules override earlier ones, so fixes are appended near the end. |
| `boot.js` | Runs before the app: parchment texture, theme colour, offline cache registration and the update prompt. |
| `cloud-config.js` | Online sync settings: the Supabase project URL and public key. Empty means sync is off. |
| `supabase/schema.sql` | The online sync database: run it in the Supabase SQL editor. |
| `sw.js` | Offline cache. Its `FILES` list must name every file the app needs. |
| `fonts/` | Alegreya (headings) and Source Sans 3 (body text). |
| `manifest.webmanifest`, `icon-*.png` | Home-screen install. |

`app.js` and `app.css` were split out of a single minified `index.html` and
formatted with Prettier. The code is readable line by line, but many names are
still the short ones the original build produced (`Z` is React, `l.jsx` creates
elements, and so on). Give things proper names as you work on them.

## When you add or rename a file

Add it to `FILES` in `sw.js`, or offline mode will break, and to `SITE` in
`tests/offline.spec.mjs`. Bump `CACHE` in `sw.js` only if you need to force
every player's cache to be rebuilt.

## Running it locally

Needs Node 22.

```bash
npm install
npm run serve
```

Then open http://127.0.0.1:8080/. Opening `index.html` straight from disk
doesn't work, because browsers won't load `app.js` as a module from `file://`.

## Tests

```bash
npx playwright install chromium
npm test
```

The tests (in `tests/`) cover the things that have broken before:
- saved data is never lost
- starter heroes and the name prompt
- import and Back navigation
- WCAG AA contrast in light and dark
- layout at desktop and phone widths
- the offline cache and the update prompt
- online sync (`tests/cloud.spec.mjs`): two devices, clashing edits, history
  and restore, deletes, and what the public key can't do

The sync tests need a local Postgres and PostgREST set up like a Supabase
project, and are skipped otherwise. CI starts them (the `cloud` job); to run
them yourself, see that job's steps and set `CF_DB_URL`, `CF_PGRST` and
`CF_JWT_SECRET`.

GitHub runs them on every pull request and on every push to `main`
(`.github/workflows/test.yml`), and posts a preview link on each pull request.

## Online sync (Supabase)

Optional. A group (your table) shares one secret group code. Everyone with it
can see and edit every hero in the group; each player picks their name, and
their heroes are listed under it. There are no accounts or passwords. Each
device still keeps its own copy, so the app works offline and syncs when it
can.

Nothing is ever lost to an edit or a delete. Before a hero is overwritten the
old copy goes into its history (at most one copy per 10 minutes of editing,
and always before a delete or a restore), and anyone in the group can restore
from it (hero ⋯ menu → History…, or Online sync → Recently deleted). Old copies
are thinned out nightly: all of the last 30 days are kept, then one a day, then
one a week after 6 months.

**Setting it up**

1. Create a free project at https://supabase.com.
2. In its **SQL Editor**, run all of `supabase/schema.sql`. Running it again
   later is safe. If it says pg_cron isn't available, turn on **pg_cron**
   under Database → Extensions and run it again.
3. Start a group: in the SQL Editor run `select cf_new_group();` and keep the
   code it returns. Only you can start groups; the website can only join one.
4. Put the project URL and the **anon** (or publishable) key, from Project
   Settings → API, into `cloud-config.js`, and publish.
5. Open the site, ⚙ → ☁ Online sync, join with the code, and copy the invite
   link for your group.

**What protects the data.** The anon key is public: it's in the page. The
database only lets it call the `cf_*` functions, never read the tables, and
every function needs a valid group code (the database stores only its SHA-256).
Never put the service_role / secret key in the site. Each group is capped at
200 heroes, 64 KB a hero, 300 portraits, 1,000 history copies a day and 240
saves a minute, so one member can't fill the free tier. Free Supabase projects
pause after about a week unused; un-pause yours in the dashboard (heroes keep
working on each device meanwhile).

## Credits

This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

That material is in `srd.json`: full text for spells, features, traits and conditions. The one-line summaries in `app.js` are the app's own. Page numbers ("PHB 58") point to the Player's Handbook (2014) and don't come from the SRD.
