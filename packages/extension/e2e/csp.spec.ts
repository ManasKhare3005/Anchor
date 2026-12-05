import type { Page } from "@playwright/test";
import { ALL_ON, setAdapt } from "./adapt.ts";
import { expect, test } from "./fixtures.ts";
import { sendToTab, tabIdOf } from "./helpers.ts";
import { goto, openShelf, remember, ring, tap } from "./panel.ts";

/**
 * M7: pages with a strict Content Security Policy (no inline styles, no inline scripts), as many
 * banks send. Anchor's ring, notes, look-alike banner and Adapt must still look right there, and
 * Show original must still remove everything.
 */

const HOME = "sites/riverbank/v1/home.html";

function at(fixtureOrigin: string, host: string, path: string): string {
  return `http://${host}:${new URL(fixtureOrigin).port}/${path}?csp=strict`;
}

/** The page's own inline styles are refused: the policy is really in force. */
async function policyActive(site: Page): Promise<boolean> {
  return site.evaluate(() => {
    const probe = document.createElement("span");
    probe.setAttribute("style", "color: rgb(1, 2, 3)");
    document.body.append(probe);
    const refused = getComputedStyle(probe).color !== "rgb(1, 2, 3)";
    probe.remove();
    return refused;
  });
}

/** Computed styles Anchor relies on, read through the open shadow roots. */
async function looks(site: Page, kind: string, selector: string) {
  return site.evaluate(
    ({ kind, selector }) => {
      const host = document.querySelector<HTMLElement>(`[data-anchor="${kind}"]`);
      const el = host?.shadowRoot?.querySelector(selector);
      if (!host || !el) return null;
      const h = getComputedStyle(host);
      const s = getComputedStyle(el);
      return {
        host: { position: h.position, zIndex: h.zIndex, pointerEvents: h.pointerEvents },
        el: { position: s.position, border: s.borderTopWidth, fontSize: s.fontSize },
      };
    },
    { kind, selector },
  );
}

test("the ring and the look-alike banner keep their looks on a strict-CSP page", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const site = await context.newPage();
  await site.goto(at(fixtureOrigin, "riverbank.test", HOME));
  expect(await policyActive(site)).toBe(true);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-btn", "Pay the light bill");

  await tap(s, "Pay the light bill");
  expect(await ring(site)).not.toBeNull();
  expect(await looks(site, "", ".ring")).toEqual({
    host: { position: "fixed", zIndex: "2147483647", pointerEvents: "none" },
    el: expect.objectContaining({ position: "fixed", border: "4px" }) as unknown,
  });

  await goto(s, at(fixtureOrigin, "rlverbank.test", HOME));
  await expect(site.locator('[data-anchor="lookalike"]').getByRole("alert")).toBeVisible({
    timeout: 10_000,
  });
  expect(await looks(site, "lookalike", ".lookalike")).toEqual({
    host: { position: "fixed", zIndex: "2147483647", pointerEvents: "none" },
    el: { position: "fixed", border: "4px", fontSize: "20px" },
  });

  await sendToTab(sw, await tabIdOf(site, sw), { type: "anchor:show-original" });
  await expect(site.locator("[data-anchor]")).toHaveCount(0);
});

test("Adapt's comfort styles apply on a strict-CSP page and Show original removes them", async ({
  context,
  serviceWorker: sw,
  fixtureOrigin,
}) => {
  await setAdapt(sw, ALL_ON);
  const site = await context.newPage();
  await site.goto(at(fixtureOrigin, "localhost", HOME));
  expect(await policyActive(site)).toBe(true);
  await expect(site.locator("style[data-anchor='adapt']")).toHaveCount(1);
  await expect.poll(() => site.evaluate(() => getComputedStyle(document.body).zoom)).not.toBe("1");

  await sendToTab(sw, await tabIdOf(site, sw), { type: "anchor:show-original" });
  await expect(site.locator("[data-anchor]")).toHaveCount(0);
  expect(await site.evaluate(() => getComputedStyle(document.body).zoom)).toBe("1");
});
