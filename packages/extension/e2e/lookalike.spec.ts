import type { Page, Worker } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { sendToTab, tabIdOf } from "./helpers.ts";
import { goto, openHelper, openShelf, remember, status, type Shelf } from "./panel.ts";
import { storedJson } from "./tasks.ts";

/**
 * M6: the look-alike warning. `*.test` hosts are mapped to the fixture server (see fixtures.ts),
 * so riverbank.test is "the bank the person uses", and near-miss addresses can serve the same
 * page. Warn only, never block; Show original removes it; the helper can mark a website fine.
 */

const WORDS = /^Careful: this is not the riverbank\.test website you usually use\. This one is /;

/** The ASCII host for a Unicode one, as the address bar shows it. */
const ascii = (host: string) => new URL(`http://${host}/`).hostname;

function at(fixtureOrigin: string, host: string, path: string): string {
  const port = new URL(fixtureOrigin).port;
  return `http://${host}:${port}/${path}`;
}

const RIVERBANK = "sites/riverbank/v1/home.html";
const BRIGHTLINE = "sites/brightline/v1/home.html";

function banner(site: Page) {
  return site.locator('[data-anchor="lookalike"]').getByRole("alert");
}

/** The page has been checked: the panel has said what it says on this page. */
async function visit(s: Shelf, url: string): Promise<void> {
  await goto(s, url);
  // The warning comes after the page has settled; give the check its time.
  await s.site.waitForTimeout(1500);
}

async function setup(
  context: Parameters<typeof openShelf>[0],
  sw: Worker,
  extensionId: string,
  fixtureOrigin: string,
): Promise<Shelf> {
  const site = await context.newPage();
  await site.goto(at(fixtureOrigin, "riverbank.test", RIVERBANK));
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-btn", "Pay the light bill");
  return s;
}

test("the real site gets no warning; near-miss addresses that look like it do", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(180_000);
  const s = await setup(context, sw, extensionId, fixtureOrigin);

  await visit(s, at(fixtureOrigin, "riverbank.test", RIVERBANK));
  await expect(status(s)).toHaveText("Tap a button, and I'll show you where it is.");
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);
  // Another website altogether: nothing.
  await visit(s, at(fixtureOrigin, "brightline.test", BRIGHTLINE));
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);
  // The page script runs on every website (D-020); one with nothing saved leaves no trace.
  type Trace = { anchor: { health: object; lookalikes: object } };
  const trace = (JSON.parse(await storedJson(sw)) as Trace).anchor;
  expect(Object.keys(trace.health)).not.toContain("brightline.test");
  expect(trace.lookalikes).toEqual({});

  for (const host of ["rlverbank.test", "www.riverbank-login.test", ascii("rіverbank.test")]) {
    await visit(s, at(fixtureOrigin, host, RIVERBANK));
    await expect(banner(s.site), host).toHaveText(WORDS);
    await expect(status(s), host).toHaveText(WORDS);
  }
  const here = ascii("rіverbank.test");
  await expect(banner(s.site)).toContainText(`This one is ${here}.`);

  // A near-miss address with a page that looks nothing like the bank: no warning...
  await visit(s, at(fixtureOrigin, "rlverbank.test", BRIGHTLINE));
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);
  // ...unless its letters come from another alphabet: those warn regardless.
  await visit(s, at(fixtureOrigin, here, BRIGHTLINE));
  await expect(banner(s.site)).toHaveText(WORDS);
});

test("the warning never blocks the page; Close and Show original remove it", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const s = await setup(context, sw, extensionId, fixtureOrigin);
  await visit(s, at(fixtureOrigin, "rlverbank.test", RIVERBANK));
  await expect(banner(s.site)).toBeVisible();

  // Clicks on the banner's words reach the page underneath; only Close takes clicks.
  const hit = await s.site.evaluate(() => {
    const host = document.querySelector('[data-anchor="lookalike"]');
    const p = host?.shadowRoot?.querySelector("p");
    const r = p?.getBoundingClientRect();
    if (!r) return "no banner";
    const el = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return el === host ? "banner" : "page";
  });
  expect(hit).toBe("page");
  const close = s.site.locator('[data-anchor="lookalike"]').getByRole("button", { name: "Close" });
  const box = await close.boundingBox();
  expect(box?.height).toBeGreaterThanOrEqual(44);
  // Keyboard reachable.
  await close.focus();
  await s.site.keyboard.press("Enter");
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);

  // Show original removes it too, like every Anchor change; it is back on the next load.
  await visit(s, at(fixtureOrigin, "rlverbank.test", RIVERBANK));
  await expect(banner(s.site)).toBeVisible();
  await sendToTab(sw, await tabIdOf(s.site, sw), { type: "anchor:show-original" });
  await expect(s.site.locator("[data-anchor]")).toHaveCount(0);
});

test("the helper page lists the look-alike; 'This website is fine' stops the warning", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const s = await setup(context, sw, extensionId, fixtureOrigin);
  await visit(s, at(fixtureOrigin, "rlverbank.test", RIVERBANK));
  await expect(banner(s.site)).toBeVisible();
  await visit(s, at(fixtureOrigin, "rlverbank.test", RIVERBANK));

  type Stored = { anchor: { lookalikes: Record<string, { count: number }> } };
  await expect
    .poll(
      async () =>
        (JSON.parse(await storedJson(sw)) as Stored).anchor.lookalikes["rlverbank.test"]?.count,
    )
    .toBe(2);
  // Only the domain: no page address, no page text.
  const entry = JSON.stringify((JSON.parse(await storedJson(sw)) as Stored).anchor.lookalikes);
  expect(entry).not.toContain("/sites/");
  expect(entry).not.toContain("Riverbank");
  expect(entry).not.toContain("Accounts overview");

  const helper = await context.newPage();
  await helper.goto(`chrome-extension://${extensionId}/helper.html`);
  const list = helper.getByRole("list", { name: "Websites that looked like yours" });
  await expect(list).toContainText(
    "rlverbank.test looked like riverbank.test: it is spelled almost the same. Warned 2 times",
  );
  await helper.getByRole("button", { name: "rlverbank.test is fine" }).click();
  await expect(helper.getByRole("status")).toHaveText(
    "Done. Anchor won't warn on rlverbank.test again.",
  );
  await expect(helper.locator("#lookalikes")).toHaveText("None so far.");

  // The open page drops its warning, and the next visit has none.
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);
  await visit(s, at(fixtureOrigin, "rlverbank.test", RIVERBANK));
  await expect(s.site.locator('[data-anchor="lookalike"]')).toHaveCount(0);
  await openHelper(s);
  await expect(status(s)).not.toHaveText(WORDS);
});
