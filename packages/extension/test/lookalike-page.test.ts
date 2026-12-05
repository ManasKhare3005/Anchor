import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { lookalikeWarning, resembles } from "../src/content/lookalike.ts";
import { emptyStore, type Store } from "../src/store.ts";

/** Where a page names itself (M6 resemblance; M7 added site-name tags and logos). */

function page(head: string, body: string, url = "http://rlverbank.test/login"): Document {
  return new JSDOM(`<!doctype html><html><head>${head}</head><body>${body}</body></html>`, { url })
    .window.document;
}

/** A store where the person uses riverbank.test (one saved button there). */
function store(): Store {
  const s = emptyStore();
  s.buttons.push({
    schemaVersion: 1,
    id: "b1",
    site: "riverbank.test",
    pagePattern: "/",
    signals: {
      text: "Something unrelated",
      accessibleName: "Something unrelated",
      role: "button",
      tag: "button",
      attributes: { id: "unrelated" },
      neighborText: { before: "", after: "" },
      ancestorTrail: [],
    },
    variants: [],
    createdAt: "2026-12-05T00:00:00.000Z",
    lastSeenAt: "2026-12-05T00:00:00.000Z",
  } as Store["buttons"][number]);
  return s;
}

const PLAIN = "<title>Sign in</title>";

describe("resembles: where the site's name is looked for", () => {
  it.each([
    ["the title", "<title>Riverbank - Sign in</title>", "<p>Welcome</p>"],
    ["a main heading", PLAIN, "<h1>Riverbank online</h1>"],
    ["the header", PLAIN, "<header>RIVERBANK</header>"],
    ["og:site_name", `${PLAIN}<meta property="og:site_name" content="Riverbank">`, "<p>x</p>"],
    ["application-name", `${PLAIN}<meta name="application-name" content="Riverbank">`, "<p>x</p>"],
    ["a logo in the header", PLAIN, `<header><img src="l.png" alt="Riverbank logo"></header>`],
    ["a logo linking home", PLAIN, `<a href="/"><img src="l.png" alt="Riverbank"></a>`],
    ["a logo in a banner region", PLAIN, `<div role="banner"><img alt="River Bank"></div>`],
    ["a home link's label", PLAIN, `<a href="/" aria-label="Riverbank home"></a>`],
  ])("finds it in %s", (_where, head, body) => {
    expect(resembles(page(head, body), store(), "riverbank.test")).toBe(true);
  });

  it("finds it written with look-alike letters", () => {
    expect(resembles(page(PLAIN, "<h1>Rіverbank</h1>"), store(), "riverbank.test")).toBe(true);
  });

  it.each([
    ["body text", PLAIN, "<p>Move your money from Riverbank to us today.</p>"],
    ["an image outside the header", PLAIN, `<main><img alt="Riverbank"></main>`],
    ["a meta description", `${PLAIN}<meta name="description" content="Riverbank">`, "<p>x</p>"],
    ["a link to another page", PLAIN, `<a href="/compare"><img alt="Riverbank"></a>`],
  ])("ignores %s (a page may mention any bank)", (_where, head, body) => {
    expect(resembles(page(head, body), store(), "riverbank.test")).toBe(false);
  });
});

describe("lookalikeWarning with the new name places", () => {
  it("warns on a near-miss address whose only sign of the bank is its logo", () => {
    const doc = page(PLAIN, `<header><a href="/"><img alt="Riverbank"></a></header>`);
    expect(lookalikeWarning(doc, store())).toMatchObject({
      like: "riverbank.test",
      kind: "spelling",
      here: "rlverbank.test",
    });
  });

  it("stays quiet on the same page at an unrelated address", () => {
    const doc = page(
      PLAIN,
      `<header><a href="/"><img alt="Riverbank"></a></header>`,
      "http://news.test/a",
    );
    expect(lookalikeWarning(doc, store())).toBeNull();
  });
});
