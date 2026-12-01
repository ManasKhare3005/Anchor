import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Worker } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { goto, openShelf, remember, ring, ringIsOn, tap } from "./panel.ts";
import { storedJson } from "./tasks.ts";

/**
 * M5 task 2: the page check. After each page load the content script judges the site's buttons
 * and reports to the writer. A redesign needs two separate visits; then buttons found for sure in
 * a new form learn that form (never from a wrong element, never with neighbor text).
 */

const SITE = JSON.parse(
  readFileSync(
    resolve(dirname(fileURLToPath(import.meta.url)), "../../../fixtures/sites/riverbank/site.json"),
    "utf8",
  ),
) as { features: { id: string; label: string; v1: string; v2: { selectors: string[] } }[] };

interface Stored {
  buttons: {
    id: string;
    personalName?: string;
    variants: { text: string; neighborText: { before: string; after: string } }[];
  }[];
  health: Record<
    string,
    {
      state: string;
      redesignAt: string | null;
      items: Record<string, { status: string; reasons: string[] }>;
    }
  >;
}

async function stored(sw: Worker): Promise<Stored> {
  return (JSON.parse(await storedJson(sw)) as { anchor: Stored }).anchor;
}

test("page checks: found on v1, redesign only after two visits, then buttons learn their new form", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(240_000);
  const base = `${fixtureOrigin}/sites/riverbank`;
  const site = await context.newPage();
  await site.goto(`${base}/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  for (const f of SITE.features) await remember(s, f.v1, `My ${f.id}`);
  const idOf = async (fid: string) =>
    (await stored(sw)).buttons.find((b) => b.personalName === `My ${fid}`)?.id ?? "";

  // v1: every button found where it was remembered.
  await goto(s, `${base}/v1/home.html`);
  await expect
    .poll(async () => {
      const h = (await stored(sw)).health.localhost;
      return h ? Object.values(h.items).filter((i) => i.status === "found").length : 0;
    })
    .toBe(SITE.features.length);
  const v1Checked = (await stored(sw)).health.localhost;
  expect(v1Checked?.state).toBe("normal");

  // v2, first visit: looks redesigned, but one visit isn't enough.
  await goto(s, `${base}/v2/home.html`);
  await expect.poll(async () => (await stored(sw)).health.localhost?.state).toBe("redesign");
  const h = (await stored(sw)).health.localhost;
  expect(h?.redesignAt).toBeNull();
  expect((await stored(sw)).buttons.every((b) => b.variants.length === 0)).toBe(true);
  const lost = SITE.features.filter((f) => f.v2.selectors.length === 0);
  for (const f of lost) {
    const item = h?.items[await idOf(f.id)];
    expect(item?.status, f.id).toBe("lost");
    expect(item?.reasons.length, f.id).toBeGreaterThan(0);
  }

  // Second, separate visit: confirmed.
  await site.reload();
  await expect.poll(async () => (await stored(sw)).health.localhost?.redesignAt).not.toBeNull();
  const after = await stored(sw);

  // Learned forms come only from the right element, and carry no neighbor text.
  const learned = after.buttons.filter((b) => b.variants.length > 0);
  expect(learned.length).toBeGreaterThan(0);
  for (const b of learned) {
    const f = SITE.features.find((x) => `My ${x.id}` === b.personalName);
    expect(f?.v2.selectors.length, b.personalName).toBeGreaterThan(0);
    const texts = await site.evaluate(
      (sels) =>
        sels.flatMap((sel) =>
          [...document.querySelectorAll(sel)].map((el) =>
            (el.textContent ?? "").replace(/\s+/g, " ").trim(),
          ),
        ),
      f?.v2.selectors ?? [],
    );
    for (const v of b.variants) {
      expect(
        texts.some((t) => t.includes(v.text) || v.text.includes(t)),
        `${b.personalName}: "${v.text}"`,
      ).toBe(true);
      expect(v.neighborText).toEqual({ before: "", after: "" });
    }
  }

  // Health never holds page content: no amounts, no dates, no other text from the page.
  const json = JSON.stringify(after.health);
  expect(json).not.toMatch(/\$\d|November|Balance|Checking|4821/);

  // Still never a wrong element on v2.
  for (const f of SITE.features) {
    await tap(s, `My ${f.id}`);
    if (!(await ring(site))) continue;
    // A button in a closed menu: the ring is on the menu that holds it.
    const menus = await site.evaluate((sels) => {
      const out: string[] = [];
      sels.forEach((sel, i) => {
        const summary = document
          .querySelector(sel)
          ?.closest("details:not([open])")
          ?.querySelector(":scope > summary");
        if (summary) {
          summary.setAttribute("data-test-menu", String(i));
          out.push(`[data-test-menu="${i}"]`);
        }
      });
      return out;
    }, f.v2.selectors);
    expect(await ringIsOn(site, [...f.v2.selectors, ...menus]), f.id).toBe(true);
  }
});

test("a page check from one page never calls another page's buttons lost", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  const base = `${fixtureOrigin}/sites/riverbank`;
  const site = await context.newPage();
  await site.goto(`${base}/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#transfer-btn", "Move money");
  await remember(s, "#paybill-btn", "Pay the bill");
  // Another site page with none of these buttons.
  await goto(s, `${fixtureOrigin}/pages/handlers.html`);
  await site.waitForTimeout(1500);
  const h = (await stored(sw)).health.localhost;
  const lost = Object.values(h?.items ?? {}).filter((i) => i.status === "lost");
  expect(lost).toEqual([]);
});
