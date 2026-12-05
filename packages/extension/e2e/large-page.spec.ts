import { expect, test } from "./fixtures.ts";
import { contentBundle } from "./matcher-bundle.ts";

/**
 * M7: very large pages. Since D-020 Anchor runs on every website, so its page work must stay
 * quick on big pages (long shopping lists, statements). The real content-script code is timed
 * inside Chromium on the riverbank page grown to 21,000 elements, 6,000 of them buttons and links.
 *
 * Budgets are per run of each piece, on the slowest machine we test on, with room to spare.
 * A site with nothing saved and Adapt off must cost close to nothing.
 */

const CARDS = 3000; // about 8 elements each, 2 of them interactive

const BUDGET_MS = {
  idle: 50,
  /** Anchor's own Adapt work, without the browser laying the restyled page out (see below). */
  adapt: 1500,
  check: 1000,
  lookalike: 1000,
};

test("Anchor's page work stays within budget on a 20,000-element page", async ({
  context,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const port = new URL(fixtureOrigin).port;
  const page = await context.newPage();
  await page.goto(`http://rlverbank.test:${port}/sites/riverbank/v1/home.html`);
  await page.addScriptTag({ content: await contentBundle() });

  const t = await page.evaluate((cards) => {
    type Api = {
      capture(el: Element, ctx: object): { site: string };
      parseStore(raw: unknown): { ok: true; store: unknown };
      adaptFromStore(doc: Document, store: unknown): void;
      adaptPause(): void;
      pageReport(doc: Document, store: unknown, visitId: string): unknown;
      lookalikeWarning(doc: Document, store: unknown): unknown;
    };
    const A = (window as unknown as { AnchorContent: Api }).AnchorContent;
    const ids = [
      "#transfer-btn",
      "#paybill-btn",
      "#deposit-link",
      "#statements-link",
      "#order-checks",
      "#atm-link",
    ];
    const now = new Date().toISOString();
    const fps = (url: string) =>
      ids.map((sel, i) =>
        A.capture(document.querySelector(sel) as Element, {
          url,
          now,
          ...(i < 2 ? { personalName: `My button ${i}` } : {}),
        }),
      );
    const storeOf = (buttons: unknown[], adapt: unknown) =>
      A.parseStore({
        schemaVersion: 5,
        buttons,
        routes: [],
        adapt,
        health: {},
        helperEmail: "",
        lookalikes: {},
        fineDomains: [],
      }).store;
    const here = fps(location.href);
    const bank = fps("http://riverbank.test/sites/riverbank/v1/home.html");

    // Grow the page: a long product list, like a big shopping page.
    const list = document.createElement("section");
    for (let i = 0; i < cards; i++) {
      const card = document.createElement("article");
      card.innerHTML =
        `<img alt="Item ${i}" width="40" height="40"><h3>Item ${i}</h3>` +
        `<p>Good item number ${i}, ready to ship.</p><span class="price">$${(i % 97) + 3}.99</span>` +
        `<button type="button">Add to cart</button> <a href="/item/${i}">Details</a>`;
      list.append(card);
    }
    document.body.append(list);
    const elements = document.getElementsByTagName("*").length;

    // Each piece is timed on a page already laid out, as it is 800 ms after load in real use
    // (the browser lays the page out to show it anyway).
    const time = (run: () => void) => {
      void document.body.offsetHeight;
      const start = performance.now();
      run();
      return performance.now() - start;
    };
    const off = { text: "normal", targets: false, calm: false };
    const on = { text: "largest", targets: true, calm: true };

    const idle = time(() => {
      const empty = storeOf([], off);
      A.adaptFromStore(document, empty);
      A.pageReport(document, empty, "v");
      A.lookalikeWarning(document, empty);
    });
    const adapt = time(() => A.adaptFromStore(document, storeOf(here, on)));
    // Laying the page out again with Adapt's styles (bigger text, spacing) is the browser's work,
    // done to show the page whether Anchor reads it or not: timed apart and left out.
    const css = document.querySelector("style[data-anchor='adapt']")?.textContent ?? "";
    A.adaptPause();
    const layout = time(() => {
      const st = document.createElement("style");
      st.textContent = css;
      document.documentElement.append(st);
      void document.body.offsetHeight;
      st.remove();
    });
    const check = time(() => A.pageReport(document, storeOf(here, off), "v"));
    // The slow path of the look-alike check: no name in the title or heading, so the saved
    // buttons are looked for on the page.
    document.title = "Welcome";
    (document.querySelector(".logo") as HTMLElement).textContent = "Home";
    let warned = false;
    const lookalike = time(() => {
      warned = A.lookalikeWarning(document, storeOf(bank, off)) !== null;
    });
    return { elements, idle, adapt: adapt - layout, layout, check, lookalike, warned };
  }, CARDS);

  console.log(
    `large page: ${t.elements} elements; ms: idle ${t.idle.toFixed(1)}, adapt ${t.adapt.toFixed(0)} ` +
      `(+ browser layout ${t.layout.toFixed(0)}), ` +
      `check ${t.check.toFixed(0)}, look-alike ${t.lookalike.toFixed(0)}`,
  );
  expect(t.elements).toBeGreaterThan(20_000);
  expect(t.warned).toBe(true);
  expect(t.idle).toBeLessThan(BUDGET_MS.idle);
  expect(t.adapt).toBeLessThan(BUDGET_MS.adapt);
  expect(t.check).toBeLessThan(BUDGET_MS.check);
  expect(t.lookalike).toBeLessThan(BUDGET_MS.lookalike);
});
