import type { Worker } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { goto, openShelf, remember } from "./panel.ts";
import { storedJson } from "./tasks.ts";

/**
 * Single-page apps: moving to another screen changes the address without loading a page. The
 * page check runs again once the new screen is drawn, so the helper page covers every screen.
 * In-app moves are the same visit: they never count as the second visit a redesign needs.
 */

interface Stored {
  buttons: { id: string; personalName?: string }[];
  health: Record<
    string,
    {
      items: Record<string, { status: string }>;
      pending: { visitId: string; features: { fingerprintId: string; status: string }[] } | null;
    }
  >;
}

async function stored(sw: Worker): Promise<Stored> {
  return (JSON.parse(await storedJson(sw)) as { anchor: Stored }).anchor;
}

test("a single-page app's other screen is checked after an in-app move, as the same visit", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(120_000);
  const app = `${fixtureOrigin}/spa/index.html`;
  const site = await context.newPage();
  await site.goto(app);
  const s = await openShelf(context, sw, extensionId, site);
  await expect(site.locator("#pay")).toBeVisible();
  await remember(s, "#pay", "Pay bill");
  await remember(s, "#transfer", "Send money");
  await site.locator("#nav-settings").click();
  await expect(site.locator("#password")).toBeVisible();
  await remember(s, "#password", "New password");
  await remember(s, "#address", "My address");

  const idOf = async (name: string) =>
    (await stored(sw)).buttons.find((b) => b.personalName === name)?.id ?? "";
  /** What the latest page check said about a button ("not checked": not judged on that screen). */
  const statusOf = async (name: string) => {
    const id = await idOf(name);
    const f = (await stored(sw)).health.localhost?.pending?.features.find(
      (x) => x.fingerprintId === id,
    );
    return f?.status ?? "not checked";
  };

  // A fresh load of the home screen: its buttons are checked; the settings screen's are not
  // (they belong to another screen, so they aren't "lost" here).
  const visitOf = async () => (await stored(sw)).health.localhost?.pending?.visitId ?? "";
  const earlier = await visitOf();
  await goto(s, app);
  await expect.poll(visitOf).not.toBe(earlier);
  const visit = await visitOf();
  expect(await statusOf("Pay bill")).toBe("found");
  expect(await statusOf("Send money")).toBe("found");
  expect(await statusOf("New password")).toBe("not checked");

  // An in-app move to settings: checked once the screen is drawn, without any page load.
  await site.locator("#nav-settings").click();
  await expect(site).toHaveURL(`${fixtureOrigin}/spa/settings`);
  await expect.poll(() => statusOf("New password")).toBe("found");
  expect(await statusOf("My address")).toBe("found");
  expect(await statusOf("Pay bill")).toBe("not checked");
  // The same visit as the load.
  expect(await visitOf()).toBe(visit);

  // Back with the browser's Back button: the home screen is checked again, still the same visit.
  await site.goBack();
  await expect(site.locator("#pay")).toBeVisible();
  await expect.poll(() => statusOf("Pay bill")).toBe("found");
  expect(await statusOf("New password")).toBe("not checked");
  expect(await visitOf()).toBe(visit);
});
