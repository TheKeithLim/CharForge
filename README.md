# Character Forge

Build and play D&D 5e (2014) characters in the browser. Live at
https://thekeithlim.github.io/CharForge/

Everything is saved in the player's browser (localStorage). The app works
offline and can be installed to a phone's home screen.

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

GitHub runs them on every pull request and on every push to `main`
(`.github/workflows/test.yml`), and posts a preview link on each pull request.

## Credits

This work includes material taken from the System Reference Document 5.1 ("SRD 5.1") by Wizards of the Coast LLC and available at https://dnd.wizards.com/resources/systems-reference-document. The SRD 5.1 is licensed under the Creative Commons Attribution 4.0 International License available at https://creativecommons.org/licenses/by/4.0/legalcode.

That material is in `srd.json`: full text for spells, features, traits and conditions. The one-line summaries in `app.js` are the app's own. Page numbers ("PHB 58") point to the Player's Handbook (2014) and don't come from the SRD.
