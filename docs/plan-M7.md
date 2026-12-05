# M7 plan: Hardening

Manas chose a hardening pass after M6 (2026-12-05). No new features. Since D-020 the content
script runs on every http(s) website, so most of this is about pages Anchor never met in the
fixtures.

## Order

1. **Pages with a strict Content Security Policy.** Many banks send `style-src 'self'` without
   `'unsafe-inline'`. Check in e2e that Anchor's banner, ring, notes and Adapt still look right on
   such a page, and that Show original still removes everything. Fix whatever the policy blocks
   (likely: `<style>` elements; constructable style sheets may be the way out). Verify Chrome's
   current behavior for content-script styles against the docs.
2. **Pages that aren't HTML.** Plain text, JSON, XML and SVG documents. The script starts at
   `document_start` on all of them; it must not throw, and must not add anything. E2E with a
   small file of each kind.
3. **Very large pages.** A generated page with tens of thousands of elements: time the page
   check, the look-alike check and Adapt's contrast pass. Set a budget, put it in a test, and
   speed up what misses it. A site with nothing saved and Adapt off should cost close to
   nothing.
4. **Look-alike: more places a site's name shows.** Besides `title`, `h1` and `header`, read
   `og:site_name`, `application-name`, and the `alt` text of logos in the header or the home
   link. Unit tests for each, plus a copied page that hides its name everywhere except the logo.
5. **The fix file on two machines.** E2E with two separate browser profiles: build a shelf and a
   task in one, export, import into a fresh second profile, and use both there.
6. **Manual checks.** Some things no test can do: the toolbar click, the `mailto:` link opening
   a real email app, the Copy button, and the install prompt's permission text. Write them down
   as a short checklist in `docs/manual-checks.md` for Manas to run once.
7. **Edge.** Full e2e in Edge (the M6 run was stopped by low memory).

## Done when

Each item above has its test or checklist entry, `npm run check` is green, and e2e passes in
Chromium and Edge.
