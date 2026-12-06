# Anchor — Progress

Source of truth: `CLAUDE.md` (v2). The v1 brief and log are in `docs/archive/`. Long-form
decision records are in `docs/decisions.md`.

## Done

- **v1 Phase 0 scaffold** (2026-11-14): npm workspaces, strict TS, ESLint + Prettier, matcher stub,
  WXT MV3 extension, Playwright e2e, fixture harness over 6 synthetic pairs.
- **M0: Scaffold (v2)** (2026-11-18, confirmed 2026-11-19). Plan: `docs/plan-M0.md`.
  - v2 layout; the toolbar icon opens a hello side panel; the content script doesn't touch the page
  - Hard Rule lint checks (Rules 1, 6, 7) with self-tests; bundle scan; `connect-src 'none'` CSP
    proven in e2e
  - results: 73 unit tests; e2e 7/7 in Chromium and 7/7 in Edge; fresh clone green
  - known gaps: the toolbar click is only checked through `getPanelBehavior` (needs one manual
    click); a dev-only npm audit advisory (D-004)

- **M1: Matcher and benchmark** (2026-11-21). Plan: `docs/plan-M1.md`. Report: `docs/benchmark-report.md`.
  - matcher: capture, match, tiers (score + gap), duplicate-link merging, site state + two-visit rule, menu hints
  - 3 fixture sites (v1, v2, 6 states each), 6 Maple Market pairs, 21 archived real sites (12 shopping, 3 pharmacy, 4 government, 3 bank; CVS skipped)
  - thresholds (final, 2026-11-24, fixtures + 90 confirmed labels): sure >= 0.60 / gap >= 0.15, fairly >= 0.40 / gap >= 0.12, tuned for zero wrong matches
  - results: fixtures 0 wrong (leave-one-site-out 0 wrong); 90 pre-checked real labels 74 correct, 16 not found, 0 wrong; sure 178 / 0 wrong (95% upper bound 2.1%)
  - labels confirmed by Manas 2026-11-24 (90 confirmed, 29 rejected: 15 pre-check excludes + 14 not on the before page). Final: sure 188 / 0 wrong (95% upper bound 2.0%), fairly 10 / 0; leave-one-site-out sure 188 / 1 wrong (0.5%, under the 1% target)
  - **watch (Manas: "keep an eye on it"):** the sure gap rests on one row, costco "Deals" (wrong element at gap 0.078). Without costco, calibration drops the gap to 0.05 and that row becomes the one held-out wrong. Recheck whenever labels or sites are added.

- **M2: My buttons shelf and pointing** (2026-11-21). Plan: `docs/plan-M2.md`.
  - shelf in the side panel: this site's buttons in remembered order; helper section to remember (pick on the page + name) and remove
  - storage: versioned schema, single writer in the service worker, only Anchor's own pages may write
  - pick mode swallows the whole pointer sequence; keyboard picking (Enter / Esc)
  - pointing: scroll + ring + note; dashed ring for "fairly sure"; closed menus get a ring on the menu; follows re-renders; nothing drawn when unsure
  - ask: "This website changed. Let's ask your helper." + help note (site, name, date) with Copy; signed-out pages get "You may need to sign in first."
  - Show original in the panel and in the on-page note; page DOM identical afterwards
  - fixture sweep (all 3 sites, v1, v2, moved page, 6 states, through the real panel): **0 wrong**; every state and v1 feature found; v2 8 found, 6 asked (safe), 5 correctly absent
  - results: unit 61 + 138 + 74; e2e 26/26 in Chromium and Edge
  - untested / gaps: the real toolbar-opened panel following tab switches (e2e pins the tab); Copy button (clipboard) not automated; picking inside iframes; content script still runs only on localhost fixtures. In Chromium, "Pay a bill" on riverbank v2 is asked rather than found (jsdom finds it at the "fairly" edge: gap exactly 0.20).

- **M3: Routes** (2026-11-22). Plan: `docs/plan-M3.md`.
  - store schema v2 (buttons + routes); v1 data migrates on read
  - record: the task really happens; clicks become click steps, fields become "your turn" steps (event type only, never the value); a chosen radio is stored as its group
  - guide: one step at a time in the panel, ring on the page; moves on only on the person's own (trusted) click or choice, or Next after typing; typing then pressing the button straight away moves on two steps
  - self-repair: every step is re-found by the matcher; a lost step pauses with "This step changed. Let's ask your helper." and a help note naming task, step number and label
  - detours: cookie, survey, session warning and "update your details" dialogs are named in plain words; the ring steps aside; the dialog is never touched; the guide resumes when the person answers it
  - task-flow fixtures for all three sites (v1 and v2, several pages, review pages that repeat what was typed); the M1 pages are untouched
  - v2 results (recorded on v1, guided on v2): riverbank 5 found / 1 asked; carewell 3 found / 2 asked / 1 correctly gone; brightline 3 found / 2 asked. **0 wrong.**
  - results: unit 74 + 138 + 81; e2e 43/43 in Chromium and 43/43 in Edge
  - untested / gaps: a recording or guide in progress lives in the side panel, so closing the panel loses it; contenteditable fields aren't recorded; `navigate` steps aren't recorded; detours are found by dialog role only (an overlay without a dialog role isn't named); routes across tabs or sites; M2 button picks can still keep text a page repeats next to the button (scrubbed for money, long numbers, emails and greeting names only)

- **M4: Adapt (no AI)** (2026-11-24). Plan: `docs/plan-M4.md`.
  - store schema v3: the setup answers (`adapt`, null until answered); v1 and v2 migrate on read
  - first-run setup in the panel: three plain questions, one at a time (text hard to read: No / A little / A lot; small buttons; moving or busy pages). The answers show on the page straight away; See it before / See it after; Keep, Not now, Start over. The helper can ask the questions again. No settings page.
  - comfort: page size 125% / 150% (CSS zoom on body), text spacing, contrast raised to 4.5:1 (keeping the hue), 44px targets, calm motion, clutter hiding (blocks the site names as ads / sponsors / promos / newsletters, and ad-sized third-party frames)
  - never-hide list (Hard Rule 2): digits, money, dates, legal words, alerts, dialogs, live regions, consent and session wording, form fields, the person's own buttons and task steps
  - the person's own names beside the site's buttons, only on sure matches, in their own overlay; the site's label is unchanged
  - Show original (panel or on-page note) takes off everything; "Show my changes again" brings it back; the next page is adapted again by itself
  - content script at `document_start`, so the stylesheet lands before the first paint
  - results:
    - on all 62 fixture pages with everything on, every fact keeps its text and stays visible, and Show original restores the page DOM exactly
    - the M2 sweep with Adapt at its largest gives the same outcomes, 0 wrong, and the ring's centre hits the element
    - unit 107 + 138 + 81; e2e 54/54 in Chromium and Edge
  - **two bugs the tests caught:**
    - the on-page note's Show original left Adapt and names on the page (Hard Rule 4)
    - Chrome left `style=""` after restoring inline styles. Fixed by writing the attribute, then removing it.
  - untested / gaps:
    - videos, GIFs and script-driven carousels keep moving: CSS can't stop them, and pausing them from script changes the page
    - contrast skips text over images or gradients, and text inside dialogs and alerts
    - the contrast pass reads every text element's style, which may be slow on very large pages
    - name tags aren't linked to their button for screen readers (they're in Anchor's overlay, with a label naming the button)
    - clutter only covers what the site names as clutter
    - text size uses CSS zoom, which works in Chrome and Edge (other browsers aren't targeted yet)

- **M5: Helper tools** (2026-12-01). Plan: `docs/plan-M5.md`.
  - store schema v4: site health and the helper's email address; v1 to v3 migrate on read
  - page check after each load:
    - judges this site's buttons and task steps, grouped by the page they were recorded on, so another page's buttons are never called lost
    - reports tiers, scores and the matcher's fixed reasons only
    - content scripts may send this one request, and only about their own tab's site
  - self-update: when two separate visits agree on a redesign, buttons and steps found for sure in a new form learn that form as a variant (at most 3, never with neighbor text)
  - helper page (`helper.html`, linked from "For helpers"):
    - each site's state in plain words
    - each button: found, looks different or not found, with the matcher's reasons
    - tasks with broken steps
  - help note: "Email it to my helper" (`mailto:` with only the note, to the helper's saved address); Copy still there
  - re-pick: "Pick again" for a button (keeps its name, id and place on the shelf); "Pick this step again" when a guided step is lost (the task carries on)
  - fix file:
    - a JSON file of buttons and tasks, saved through a blob link
    - opening one shows what it will change before saving; bad files are refused calmly
    - holds no health, setup answers or anything typed
  - results:
    - unit 129 + 138 + 81
    - e2e 61/61 in Chromium and Edge
    - on riverbank v2, only the right elements were learned from, and the shelf stays at 0 wrong afterwards
  - untested / gaps:
    - ~~the page check runs once per page load~~ fixed 2026-12-03: single-page apps are checked again after each in-app address change (see below)
    - the helper page isn't behind a PIN (question 3: Manas, 2026-12-03: leave it for now, revisit when everything is built)
    - the fix file is moved by hand (by design: no servers)
    - ~~export and import were tested in one browser, not across two machines~~ M7: two separate browser profiles
    - the `mailto:` link is checked, but opening a real email app isn't (now in `docs/manual-checks.md`)

- **M5 follow-up: single-page apps** (2026-12-03).
  - `src/content/soft-nav.ts` watches for in-app address changes (Navigation API, popstate, hashchange, or a re-render with a new address), waits until the page is quiet (800 ms, at most 5 s), then the page check runs again; at most 20 re-checks per load
  - if nothing at all is found, the check looks again twice, 1 s apart, before reporting (a "Loading…" screen isn't reported as lost)
  - fixture: `fixtures/spa/index.html` (pushState router that draws each screen 300 ms later)
  - tests: 5 unit (jsdom, fake timers), 1 e2e (other screen checked after an in-app move and after Back, same visit id)

- **M6: Look-alike warning** (2026-12-03). Plan: `docs/plan-M6.md`.
  - `src/lookalike.ts` (pure, no dependency): punycode decoding, look-alike skeletons (Cyrillic, Greek, accents, `rn`/`m`, `0`/`o`...), spelling distance, brand words, other endings
  - warns when the address is a near miss of a site with saved buttons or tasks **and** the page resembles it (a saved button found for sure, or the site's name in the title or main heading); letters from another alphabet warn regardless
  - banner in its own Shadow DOM host (`data-anchor="lookalike"`), `role="alert"`, clicks pass through except on Close (44px, keyboard); Show original removes it; the side panel says the same words when idle
  - helper page: "Websites that looked like yours" (domain, which site, why, count, dates) and "This website is fine"
  - store v5: `lookalikes` (domain only, at most 50) and `fineDomains`; v1 to v4 migrate on read
  - content scripts may report a warning only about their own tab; the writer judges the near miss itself
  - the content script also runs on `http://*.test/*` (reserved name, never a real site) so e2e can serve look-alike domains; e2e maps `*.test` to the fixture server
  - results: unit 174 + 138 + 81; e2e 65/65 in Chromium. Edge not yet run for M6 (the run was stopped by the system for low memory, not by a failure)
  - untested / gaps:
    - real look-alike sites: none tested (fixtures only, by design); the script now runs on real sites (D-020)
    - ~~the brand-in-title check reads only `title`, `h1` and `header`~~ widened in M7: also site-name tags and logo alt text. A copied page that hides its name everywhere and has none of the person's buttons still won't warn (unless its letters are from another alphabet)
    - "other ending" warns on a real sister site (e.g. a `.co.uk` of a `.com` the person uses) if it looks alike; the helper can mark it fine

- **Every website** (2026-12-05, D-020). The content script runs on every `http` and `https` page (top frame), so the look-alike warning and Adapt work on real sites. No host permissions, no `file://`. On a site with nothing saved it stores nothing.
  - tests: manifest e2e pins the match list; look-alike e2e checks an unrelated site leaves no trace

- **M7: Hardening** (2026-12-05, Manas chose it after M6). Plan: `docs/plan-M7.md`. No new features.
  - strict-CSP pages (no inline styles or scripts, as many banks send): ring, banner and Adapt keep their looks; Show original removes all. Nothing to fix: Chrome lets content-script styles through (e2e proves the policy was in force)
  - non-pages: the content script now stands down on text, JSON, XML, SVG and other files (before, text and JSON got Adapt's zoom)
  - large pages (21,000 elements, 6,000 buttons and links): Anchor's own Adapt work 2.6 s → 0.55 s; page check about 2 s → 0.35 s; look-alike check 0.17 s. Text work is cached per string, and the page check indexes the page once. Match results unchanged (benchmark numbers identical). Budgets in an e2e test.
  - the browser's own relayout for Adapt's styles on that page is 1.2–1.4 s (bigger text and spacing reflow everything). It is the browser's work to show the page and is not counted in the budget
  - look-alike: also reads `og:site_name`, `application-name`, logo alt text in the header or home link, and the home link's label. Body text is still ignored
  - fix file: made in one browser profile, opened in a fresh second one, and used there (button found, task listed)
  - `docs/manual-checks.md`: 9 checks no test can do (install prompt, toolbar click, email app, clipboard, screen reader, high contrast, browser zoom, a big real page)
  - benchmark report regenerated: only change is riverbank v2 site state now "redesign" (stale since the 2026-11-24 presence floor; same result without the M7 changes)
  - results: unit 176 + 138 + 81; e2e 70/70 in Chromium. Edge not run: stopped twice by the system for low memory (during the build, before any test), never by a failure
  - untested / gaps: Edge e2e for M6 and M7 (low memory); the manual checks; the Adapt relayout cost on very large pages (browser-side)

- **Live websites** (2026-12-06, Manas asked). `npm run test:live` (opt-in: needs the network; not in `check` or `test:e2e`). Report: `docs/live-report.md`.
  - one browser tours the 22 benchmark sites' public home pages: never signed in, nothing typed; each saves one header button, reloads, taps it (plain and with Adapt at its largest), then Show original
  - every page that loaded was left untouched until a button was saved; Show original cleaned up everywhere; no false look-alike warning across all 22 (each checked against the buttons saved on earlier sites)
  - found for sure, ring on the right button, with and without Adapt: Amazon, Home Depot, Rite Aid, SSA, USPS, IRS, Chase, Wells Fargo (Walgreens too on the first run; with Adapt it said "inside a menu")
  - Costco: "Orders & Returns" reported as inside a menu after a reload (honest, not a wrong guess, but a visible copy may exist: worth a look)
  - Medicare: a popup in a frame covered every button (Escape didn't close it): not tested
  - 12 sites block automated browsers (403, 429, captcha, Access Denied); a person's own browser isn't affected. Which ones varies between runs

## In progress

- Nothing. M7 is done; no milestone is planned after it.

## Decisions made

- 2026-12-05: Files that aren't web pages (text, JSON, XML, SVG, images) get nothing from Anchor, not even Adapt: they're files, not pages, and the cautious choice is to leave them as served.
- 2026-12-05: Large-page budgets count Anchor's own work only. Relaying out the page for Adapt's bigger text is the browser's work, done to show the page either way.
- 2026-12-05: Look-alike names are read only where a page names itself (title, headings, header, site-name tags, logos, home link), never body text: any page may mention a bank.
- 2026-12-05: The content script runs on every http(s) website, top frame only (Manas approved broad access; D-020). `<all_urls>` and `file://` not needed.
- 2026-12-03: Look-alike resemblance needs a "sure" match of a saved button, not "fairly sure": "fairly" fired on another utility's own "Pay a bill" button in the fixtures.
- 2026-12-03: Letters from another alphabet that spell one of the person's sites warn even when the page doesn't resemble it: there is almost no innocent use.
- 2026-12-03: The warning has no "trust this site" button for the person (a phishing page wants exactly that click). Only the helper page can mark a website fine.
- 2026-12-03: Only the look-alike's domain is stored for the helper, never the full address or page text.
- 2026-12-03: In-app moves in a single-page app are the same visit as the page load (one visit id per load). They never count as the second visit a redesign needs; a real second load is still required. Cautious: a person flipping between screens once shouldn't confirm a redesign.
- 2026-12-01: The page check judges fingerprints grouped by the page they were recorded on. Another address's group is judged only when at least half of it is present. Otherwise every other page would report the home page's buttons as lost.
- 2026-12-01: Content scripts may write one thing: a page check about their own tab's site (checked against the sender's tab URL). Everything else stays panel-only.
- 2026-12-01: Self-update adds the new form as a variant and keeps the original (the old layout may come back, e.g. A/B tests). Only from "sure" matches on a redesign confirmed on two visits, never with neighbor text, at most 3 variants.
- 2026-12-01: No PIN on the helper page for now (question 3 still open). The page shows no page content and changes nothing without the helper confirming, so opening it by accident is harmless. Cautious default until Manas decides.
- 2026-12-01: "Open the helper page" is a plain link, not `tabs.create` (the Hard Rule 1 lint forbids scripted navigation, and a link needs no exception).
- 2026-11-24: Text size is CSS `zoom` on `body`, not root font size (most sites size text in px, so it would do nothing) and not browser zoom (that's the person's own tool, Hard Rule 9). Anchor's overlays sit outside `body`, and Chrome 128+ reports zoom-scaled rects, so the ring stays on target (checked in e2e).
- 2026-11-24: The contrast fix may recolour a fact (e.g. a faint price), keeping its hue. Its text and visibility never change. A fact you can't read isn't "shown"; Hard Rule 2 is checked on text and visibility.
- 2026-11-24: Clutter is only what the site itself names as clutter, and never anything holding a fact. Hiding too little is clutter; hiding too much could hide a fact.
- 2026-11-24: Calm motion uses 0.01ms (not 0s) animations and transitions, so sites waiting for `transitionend` keep working.
- 2026-11-24: Names show regardless of the setup answers (they're the person's own words), and only for sure matches (Hard Rule 5).
- 2026-11-24: E2E tests of the shelf and tasks start with setup answered "No" to everything; setup tests start as a fresh install (`firstRun` fixture option).
- 2026-11-24: Site state counts a feature as "still on the page" from score 0.35 (`PRESENCE_FLOOR`), separate from the fairly-sure bar (now 0.40). Raising the pointing bar had turned the riverbank redesign into "unknown"; site state never points at anything, so the lower floor carries no wrong-match risk.
- 2026-11-24: Labels with no feature on the before page are marked rejected (nothing to find), so the report no longer counts them as unreviewed.
- 2026-11-22: Once a field has been filled in during a recording, later steps keep no neighbor text. Review pages repeat what was typed right next to the button (found by the e2e marker test). The matcher skips an empty neighbor signal, so only that weak signal is lost.
- 2026-11-22: A chosen radio button is stored as its group (first option + the legend as the label). Which option the person picked is their answer, not a step.
- 2026-11-22: A step is only looked for when its page is showing, judged from the other steps recorded on the same page. Found in e2e: a lost "Review payment" step matched "Confirm and pay" on the next page.
- 2026-11-22: Typing doesn't move the guide on by itself (Anchor can't tell when the person is finished); the person taps Next, or presses the next button straight away. Scripted (untrusted) events never move it on.
- 2026-11-22: A lost step still offers Next, so the person can carry on once the helper has helped.
- 2026-11-22: Show original also stops recording and guiding.
- 2026-11-22: The on-page note sits beside the element and lets clicks through, so it never covers the next control.
- 2026-11-22: Task-flow fixtures live in `fixtures/tasks/`. The M1 home pages are unchanged, so the benchmark and drift guard don't move.

- 2026-11-21: The side panel's own name field is read through one audited helper (`readNameField`). Hard Rule 7 covers what the person types into websites; this field is where the helper names a shelf button for Anchor.
- 2026-11-21: Only Anchor's own pages may write the shelf: the service worker checks the sender's URL is the extension origin (content scripts share the extension id but report the page URL).
- 2026-11-21: Pointing never focuses the element (focus can open site menus). The panel status is a live region, so screen readers hear the result.
- 2026-11-21: A button hidden in a closed menu: the ring goes on the menu (`<summary>` or nearest visible ancestor) with "Open the menu, and I'll show you", and moves to the button once the person opens it. Anchor never opens the menu.
- 2026-11-20: Calibration optimizes for **zero** wrong matches on the calibration set (a margin under the 1%/5% targets). Tuning up to 5% overfit: leave-one-site-out "fairly" wrong rate was 10.8%, while zero-tolerance held out at 0 wrong.
- 2026-11-20: Copies of the same link (same address + same label) are one feature, not rivals. Buttons without a link are never merged.
- 2026-11-20: The accessible name only counts as a separate signal when it differs from the visible text (it was double-counting the label).
- 2026-11-20: Lexicon change after freeze: "pharmacy" removed from the prescriptions group (it caused a misleading hint on fixtures).
- 2026-11-20: No `Claude-Session:` or other AI lines in commits (Manas's rule). 2026-11-24: the one commit that had one (`6187602`) was rewritten and force-pushed at Manas's request; old history kept locally on branch `backup/pre-trailer-rewrite`.

- 2026-11-20: The matcher may read the `value` attribute of `<input type=submit|button|reset>` only. That attribute is a caption the site wrote, which nobody can type into. It goes through one audited helper (`buttonInputLabel`) with an eslint exception and tests proving no other input type is read (Manas).
- 2026-11-20: eBay and Kohl's: retry with other archive dates **and** add two more shopping sites (Manas: "it only makes our case more accurate").

- 2026-11-19: `MYCLAUDE.md` renamed to `CLAUDE.md`, so Claude Code loads it every session (Manas).
- 2026-11-19: Push to `origin/main` after each finished task, without asking. Short summary at the
  end of each milestone (Manas).
- 2026-11-19: The real-site benchmark starts with generic shopping sites, then pharmacy, government
  and bank public pages (Manas).
- 2026-11-19: Keep the 6 Maple Market pairs as extra matcher fixtures (Manas).
- 2026-11-19: Benchmark site HTML is cached git-ignored. Only `sites.json` + labels are committed
  (avoids redistributing site HTML).
- 2026-11-19: A hand-made concept lexicon handles renames without AI. It is frozen before real-site
  labels are seen.
- 2026-11-19: Below "fairly sure", `element` is `null`. Nav and menu hits go in a separate
  `menuHint` (Hard Rule 5).
- 2026-11-18: v2 (`CLAUDE.md`) replaces the v1 brief. Restore mode is dropped and everything goes
  through the side-panel shelf.
- 2026-11-18: Matcher takes DOM in (D-015). No pixel positions (D-016).
- 2026-11-18: Side panel replaces the popup; strict CSP; Hard Rule lint + bundle scan (D-017).
  Edge e2e automated (D-018).
- 2026-11-18: Keep WXT 0.21.5 (maintained; side panel docs verified). Vite's preload polyfill is
  off because it contains `fetch`.
- 2026-11-18: `CLAUDE.md` is excluded from Prettier so it stays as Manas wrote it.
- 2026-11-14 (v1, still valid): npm workspaces; ESLint + Prettier; TS 6.0; zod; Playwright's
  bundled Chromium; ground truth only in fixture metadata; "fairly sure" counts as confident when
  scoring wrong matches; commits authored by Manas only.

## Carried from the superseded v1 Phase 1 plan, for M2

- Single writer for storage, through the service worker.
- Picking swallows the whole pointer sequence (`pointerdown` / `mousedown` / `click`), with a
  fixture that has a `mousedown` handler to prove it.

## Questions for Manas

1. Are the wrong-match targets (1% sure, 5% fairly sure) right? (after the first M1 report)
2. License and public name for the repository.
3. Should the helper page sit behind a simple PIN? (M5) Manas, 2026-12-03: leave it for now, revisit once everything is built.
4. Host permissions for real sites: the content script runs only on localhost and `*.test`. Look-alike warnings (M6) only help if it runs on every site; that needs broad host access ("Read and change all your data on all websites"). Which way? Manas, 2026-12-05: take it (D-020).

## M1 notes so far (untuned placeholder thresholds)

- Maple Market pairs: 9 correct, 1 correct-absent, 2 not-found, 0 wrong.
- Fixture sites (135 feature × scenario runs): 105 correct, 21 correct-absent, 8 not-found,
  **1 wrong at "fairly"**: the planted decoy "Pay my bill by phone" beat the real "Make a payment"
  (brightline). All 6 non-redesign states match like v1. Tuning happens in task 1.9.
- Site state: all 18 non-redesign state pages classified exactly (logged-out ×3, normal ×15). The
  three v2 redesigns currently read "unknown" (fewer than half the features found before tuning).
  That's safe; the target after tuning is "redesign".
- Elsewhere search: both "moved to another page" fixtures get the right nav-link hint
  ("Deposit a check" → "Mobile deposit", "Report an outage" → "Outage center"); hints never become
  the pointed-at element.
- First report (`docs/benchmark-report.md`, fixtures only, untuned): sure 109 correct / 0 wrong
  (95% upper bound 3.4%); fairly 5 / 1 wrong (the planted decoy). Ablation shows text and
  accessible name double-count: turning either off _improves_ utility. That's the main tuning target.
  The lexicon puts "pharmacy" in the prescriptions group, which causes misleading hints. Fix before
  the lexicon freeze.
- Real sites: 8 of 10 shopping sites archived (eBay and Kohl's "after" downloads keep failing). The
  proposer suggested 48 labels; Claude's pre-check marks 36 ok, 7 exclude, 5 skipped. Preview on the
  36 (unconfirmed, not used for tuning): sure 21 correct / 0 wrong, fairly 5 / 1 wrong, 9 not found.
  Nearly all of those 9 are the same link shown twice (gap 0.00), which task 1.9 addresses.
- A fetcher bug was found and fixed: block-page detection matched `CAPTCHA_ENABLED` inside script
  configs, which wrongly rejected real pages.
- In real Chromium: capture → match works on fixture v1 → v2, the visual signal is present (real
  layout), removed features return no element, the cookie-popup state is "normal", and the bundled
  matcher passes the Rule 1/6 scan.
- After task 1.9 (interim thresholds: sure ≥ 0.60 / gap ≥ 0.25, fairly ≥ 0.35 / gap ≥ 0.20): fixtures 0 wrong; all three v2 redesigns now classify as "redesign"; leave-one-site-out 0 wrong; 54 pre-checked real labels: 45 good, 0 wrong. Report total: sure 150 correct / 0 wrong (95% upper bound 2.5%), fairly 14 / 0.
- All 21 real sites with pre-checked labels (90 ok, unconfirmed): 74 correct, 16 not found, **0 wrong**. By category: bank 10/11, government 12/15, pharmacy 6/9, shopping 46/55, with no wrong match in any. Report totals: sure 178 / 0 wrong (95% upper bound 2.1%), fairly 15 / 0.
