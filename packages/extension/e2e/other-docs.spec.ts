import { ALL_ON, setAdapt } from "./adapt.ts";
import { expect, test } from "./fixtures.ts";
import { sendToTab, tabIdOf } from "./helpers.ts";
import { openShelf, remember } from "./panel.ts";

/**
 * M7: since D-020 the content script starts on every http(s) document, including ones that
 * aren't web pages: plain text, JSON, XML and SVG files. Anchor must leave them exactly as they
 * are (no overlay, no Adapt style, no warning) and must not break on them.
 */

const FILES = ["other/notes.txt", "other/data.json", "other/feed.xml", "other/logo.svg"];

test("text, JSON, XML and SVG files are left untouched, even with Adapt on and on a near-miss address", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const port = new URL(fixtureOrigin).port;
  // A saved button on riverbank.test, so the look-alike check has something to compare with.
  const site = await context.newPage();
  await site.goto(`http://riverbank.test:${port}/sites/riverbank/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-btn", "Pay the light bill");
  await setAdapt(sw, ALL_ON);
  // Control: on a real page the same script answers.
  expect(await sendToTab(sw, await tabIdOf(site, sw), { type: "anchor:ping" })).toEqual({
    ok: true,
  });

  for (const host of ["localhost", "rlverbank.test"]) {
    for (const file of FILES) {
      const url = `http://${host}:${port}/${file}`;
      const page = await context.newPage();
      await page.goto(url);
      await page.waitForLoadState("load");
      // Long enough for the page check and the look-alike check (800 ms after load) to run.
      await page.waitForTimeout(1500);
      // Chrome draws XML with its own tree viewer (its own styles), so the test looks only for
      // Anchor's traces: a marked node or Adapt's zoom.
      const seen = await page.evaluate(() => ({
        anchorNodes: document.querySelectorAll("[data-anchor]").length,
        zoom: document.body ? getComputedStyle(document.body).zoom : "1",
      }));
      expect(seen, url).toEqual({ anchorNodes: 0, zoom: "1" });
      // The script stood down at once: nothing on the file answers (the panel says it can't help).
      const tab = await tabIdOf(page, sw);
      const answer = await sw.evaluate(async (tabId) => {
        const c = (
          globalThis as unknown as {
            chrome: { tabs: { sendMessage(id: number, m: unknown): Promise<unknown> } };
          }
        ).chrome;
        return c.tabs.sendMessage(tabId, { type: "anchor:ping" }).then(
          () => "answered",
          () => "no answer",
        );
      }, tab);
      expect(answer, url).toBe("no answer");
      await page.close();
    }
  }
});
