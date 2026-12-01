# M5 plan: Helper tools

## Goal (from CLAUDE.md)

- **Helper page:** what changed on each site, what could not be found, which routes broke, with
  the matcher's reasons.
- **Help note:** a short pre-written message (site, route, step; no page content) sent through
  `mailto:` or copied as text.
- **Fix file:** export and import of fingerprints and routes as validated JSON, so a helper can
  repair a step and send it back.
- **Re-pick** a lost button.
- Plus, from § Matching approach: "Most found in new places: redesign. **Update fingerprints**,
  tell the helper", and only after the same result on two separate visits.

## Done when

E2E tests on the fixture sites:

1. **Health:**
   - After visits to a redesigned page, the helper page shows the site as redesigned, after two
     visits only.
   - It lists the buttons and task steps that weren't found, with the matcher's reasons, and
     marks the tasks that have a lost step.
   - The page shows no page content: no amounts, nothing typed, no text from the site except the
     labels Anchor already stores.
2. **Self-update:** on a confirmed redesign, buttons found for sure in their new form get that
   form added as a variant. The variant is never taken from a wrong element and never carries
   neighbor text. The sweep stays at 0 wrong.
3. **Re-pick:**
   - A button lost on v2 is picked again in the panel. It keeps its name and its place on the
     shelf, and is found for sure on v2.
   - A lost task step can be picked again the same way.
4. **Help note:** "Email it to my helper" opens a `mailto:` link holding only the note (site,
   name or task and step, date), addressed to the helper's address when one is saved. Copy
   still works.
5. **Fix file:**
   - Export writes a JSON file of buttons and tasks.
   - Importing it in a fresh browser gives the same shelf and tasks.
   - A bad or foreign file is refused calmly and changes nothing.

## Architecture

- **Store v4:**
  - `health: Record<site, SiteHealth>`:
    - `SiteHealth` = `{ state, checkedAt, pending, redesignAt, items }`
    - `pending`: the previous visit's observation, for the two-visit rule
    - `items`: per fingerprint id `{ status: found | changed | lost, tier, score, gap,
reasons, at }`
  - `helperEmail?: string`
  - v1 to v3 migrate on read.
- **Page check (content):**
  - After each page load (debounced, and after SPA re-renders), the content script judges this
    site's buttons and task steps that were recorded on _this page pattern_. A step from another
    page is never counted as lost here.
  - It sends one `anchor:seen` report: the site observation, each item's tier / score / gap /
    reasons, and for sure-and-changed items the new signals, with **no neighbor text**.
- **Writer:**
  - Content scripts may send exactly one request kind, `anchor:seen`, accepted only for
    fingerprints whose `site` equals the sending tab's site. Everything else stays panel-only.
  - Health updates follow the two-visit rule (`confirmRedesign`). On a confirmed redesign, the
    new signals become a variant: at most 3, oldest dropped.
- **Re-pick:** `shelf-repick {id, fingerprint}` keeps id, name, createdAt and shelf position.
  `shelf-route-step-repick {routeId, index, fingerprint}` keeps the step kind and instruction
  style. A re-pick clears the item's health.
- **Helper page:** a new extension page, `helper.html`, opened from "For helpers" in the
  panel. Per site:
  - the state in plain words
  - buttons (found / changed / not found + reasons)
  - tasks (with the broken steps)
  - the helper's email address
  - Export / Import
- **Fix file:** `{ anchorFix: 1, exportedAt, buttons, routes }`.
  - Validated with zod; 1 MB maximum; at most 500 buttons and 200 routes.
  - Import shows what will change, then the helper confirms. Merge by id; nothing else in the
    store is touched.
  - Export uses a blob link the helper clicks. No downloads permission, no network.

## Tasks

1. Store v4, health reducer with two-visit rule and variants, re-pick reducers, fix-file schema
   and merge. Unit tests.
2. Page check in content + `anchor:seen` + writer sender rules. E2E: health after visits,
   self-update.
3. Re-pick in the panel (buttons, lost steps). E2E.
4. Helper page: health view, helper email, help note mailto (panel and page), export/import.
   E2E, including the no-page-content check.
5. Docs.

## Hard Rule checks

- 6: `mailto:` and blob downloads only; the bundle scan stays green.
- 7: variants and reports carry no neighbor text, and nothing reads `.value`. The fix file holds
  only what is already stored.
- 8: no remote anything; the helper works on this device or by sending a file.
- 5: self-update only from sure matches on a confirmed redesign.
