# M6 plan: Look-alike warning

## Goal (from CLAUDE.md)

Compare the current site with the sites the person really uses. If the page resembles one of
them but the domain differs (near-miss spelling, look-alike characters, same brand words), show a
calm warning. Warn only; never block. No AI (Hard Rule 10), no network (Hard Rule 6).

## What counts as "the sites the person really uses"

The sites with saved buttons or tasks. These are the sites the helper set up. Any of them can
be the one that is imitated.

## How a near miss is found (pure, `src/lookalike.ts`)

The address is compared by its registrable domain (`rlverbank.test` against `riverbank.test`),
looking at the name part (`rlverbank`) and the ending (`.test`).

1. **Look-alike characters.**
   - Punycode (`xn--…`) is decoded to Unicode. The decoder is a small RFC 3492 implementation, so
     no dependency is added.
   - Each name is mapped to a "skeleton": common Cyrillic and Greek letters that look Latin, and
     confusable runs such as `rn`→`m`, `vv`→`w`, `0`→`o`, `1`/`I`→`l`.
   - Equal skeletons on different domains are a near miss.
2. **Near-miss spelling.** The Damerau-Levenshtein distance between names is 1 for names of 5
   or more letters, or at most 2 for names of 9 or more. Short names are too easy to hit by
   chance.
3. **Same brand words.**
   - The trusted name appears inside the other host as a whole word or a hyphen part:
     `riverbank-login.test`, `riverbank.secure-pay.test`, `myriverbank.test`.
   - This counts only for names of 5 or more letters.
4. **Other ending:** the same name with a different ending (`riverbank.co` against
   `riverbank.com`).

Never a near miss:

- an exact match
- any site the person already uses (two trusted sites never warn about each other)
- any domain the helper has marked as fine

## When the warning shows

The page must also **resemble** the trusted site. Either of these is enough:

- At least one of the trusted site's saved buttons or task steps is found on the page at
  "sure" (the copied-page case). This uses the existing matcher.
- The trusted brand word appears in the page title or a main heading.

The exception is **look-alike characters**: those warn even without a resemblance, because
they are almost never innocent.

## What the person sees (calm, Hard Rules 3, 4 and 9)

- A banner on the page, in its own Shadow DOM host `data-anchor="lookalike"`. Its role is
  `alert`, so screen readers say it once.
- The wording:
  > "Careful. This is not the riverbank.test website you usually use. This one is
  > rlverbank.test. Please ask your helper before typing anything here."
- One "Close" button (44px, keyboard reachable). Nothing is hidden, disabled or blocked; the
  page works as normal.
- "Show original" removes it like every other Anchor change.
- If the side panel is open on that tab, its status line shows the same words.

## What the helper sees

- The helper page gets a "Websites that looked like yours" section. Each entry shows:
  - the domain, and which site it resembled
  - why: look-alike letters, spelling, brand words, or another ending
  - when it was first and last seen, and how many times
- A "This website is fine" button marks the domain as fine; there are no more warnings for it.
  Only the helper page can do this. The person's banner has no "trust" button, because a
  phishing page would want exactly that click.
- Only the domain is stored, never the full address or anything on the page.

## Storage

- Store schema v5 adds:
  - `lookalikes: Record<domain, {like, kind, firstSeen, lastSeen, count}>`, capped at 50
  - `fineDomains: string[]`
- v1 to v4 migrate on read.
- Content scripts may send one more report, `anchor:lookalike-seen`. The writer checks that its
  domain equals the sender's tab domain, as with `anchor:seen`.
- The decision itself is made in the content script from the store it already reads. The report
  only feeds the helper page.

## Where the content script runs

- It still runs only on `localhost` and `127.0.0.1`, plus `http://*.test/*` so that look-alike
  domains can be tested. `.test` is reserved (RFC 2606) and never a real site.
- E2E maps `*.test` to the fixture server with Chromium's `--host-resolver-rules`.
- Real sites still wait on the host-permission question.

## Order

1. `src/lookalike.ts`: punycode decoding, skeletons, distance, brand words, the near-miss
   verdict. Unit tests with a table of pairs, both warn and don't-warn.
2. Store v5 with migration, the writer's report path, and the helper's "fine" request. Unit
   tests.
3. Content: the resemblance check, the banner (Shadow DOM, Show original), the report, and the
   panel status line.
4. The helper page section, with "This website is fine".
5. E2E (Chromium and Edge) on `*.test` hosts that serve the riverbank fixture:
   - The real `riverbank.test` shows no warning.
   - `rlverbank.test` (spelling), `riverbank-login.test` (brand words), `xn--…` Cyrillic
     (look-alike letters) and `riverbank.example` (other ending) each warn.
   - Brightline's site on `brightline.test` shows no warning.
   - A near-miss domain serving an unrelated page shows no warning, except with look-alike
     letters.
   - Show original removes the banner, and the banner never blocks a click on the page.
   - The helper page lists the domain, and "This website is fine" stops the warning.
   - Nothing typed and no page content is stored.

## Done when

All of the above pass, `npm run check` is green, and e2e passes in Chromium and Edge.
