import { readFile } from "node:fs/promises";
import type { BrowserContext, Page } from "@playwright/test";
import { expect, test } from "./fixtures.ts";
import { goto, openHelper, openShelf, remember, status, tap } from "./panel.ts";
import { recordTask, storedJson, taskSites, typedValues } from "./tasks.ts";

/**
 * M5 task 4: the helper page, help notes by email, and the fix file. The helper sees what changed,
 * what wasn't found and which tasks broke, with the matcher's reasons, and never page content.
 */

/** Text that is on the fixture pages but must never reach the helper page. */
const PAGE_ONLY = /\$\d|Balance|November|4821|Everyday Checking/;

async function helperPage(context: BrowserContext, extensionId: string): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`chrome-extension://${extensionId}/helper.html`);
  return page;
}

test("the helper page shows the redesign, what wasn't found with reasons, and the broken task", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(240_000);
  const t = taskSites.find((x) => x.id === "riverbank");
  if (!t) throw new Error("riverbank task missing");
  const site = await context.newPage();
  await site.goto(`${fixtureOrigin}/sites/riverbank/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-btn", "Pay the light bill");
  await remember(s, "#order-checks", "Order checks");
  await remember(s, "#atm-link", "Cash machine");
  // A task recorded on the task pages, with typing in it.
  await goto(s, `${fixtureOrigin}/tasks/riverbank/${t.start}`);
  await recordTask(s, t, t.task);

  // Two separate visits to the redesigned home page; one to the redesigned bill-pay page. Each
  // visit's page check is reported before the next page opens.
  const lastVisit = async () =>
    (
      JSON.parse(await storedJson(sw)) as {
        anchor: { health: { localhost?: { pending: { visitId: string } | null } } };
      }
    ).anchor.health.localhost?.pending?.visitId ?? "";
  for (const page of [
    "sites/riverbank/v2/home.html",
    "sites/riverbank/v2/home.html",
    "tasks/riverbank/v2/billpay.html",
  ]) {
    const before = await lastVisit();
    await goto(s, `${fixtureOrigin}/${page}`);
    await expect.poll(lastVisit).not.toBe(before);
  }
  await expect
    .poll(async () => {
      const store = JSON.parse(await storedJson(sw)) as {
        anchor: { health: { localhost?: { redesignAt: string | null; items: object } } };
      };
      const h = store.anchor.health.localhost;
      return Boolean(h?.redesignAt) && Object.keys(h?.items ?? {}).length >= 6;
    })
    .toBe(true);

  const helper = await helperPage(context, extensionId);
  const box = helper.getByRole("region", { name: "localhost" });
  await expect(box.locator(".state")).toContainText("Redesigned (confirmed on two visits");
  const buttons = box.getByRole("table", { name: "Buttons on localhost" });
  await expect(buttons.getByRole("row", { name: /Order checks/ })).toContainText("Not found");
  await expect(buttons.getByRole("row", { name: /Order checks/ })).toContainText(
    "No element is similar enough.",
  );
  await expect(buttons.getByRole("row", { name: /Cash machine/ })).toContainText(/Found/);
  // The person's own name, and what the website calls it.
  await expect(buttons).toContainText('Pay the light bill (the website calls it "Pay a bill")');
  const tasks = box.getByRole("list", { name: "Tasks on localhost" });
  await expect(tasks).toContainText(`${t.task}: broken.`);
  await expect(tasks).toContainText(/Step \d+ \(".+"\) not found\./);

  // Never page content, never anything typed.
  const text = (await helper.locator("body").textContent()) ?? "";
  expect(text).not.toMatch(PAGE_ONLY);
  for (const v of typedValues) expect(text).not.toContain(v);
});

test("help note by email: only the note, to the helper's saved address", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  const helper = await helperPage(context, extensionId);
  await helper.getByLabel(/Your email address/).fill("not an email");
  await helper.getByRole("button", { name: "Save the address" }).click();
  await expect(helper.getByRole("status")).toHaveText(
    "That doesn't look like an email address. Nothing was changed.",
  );
  await helper.getByLabel(/Your email address/).fill("helper@example.com");
  await helper.getByRole("button", { name: "Save the address" }).click();
  await expect(helper.getByRole("status")).toHaveText("Saved.");

  const site = await context.newPage();
  await site.goto(`${fixtureOrigin}/sites/riverbank/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#order-checks", "Order checks");
  await goto(s, `${fixtureOrigin}/sites/riverbank/v2/home.html`);
  expect(await tap(s, "Order checks")).toBe("This website changed. Let's ask your helper.");
  const note = (await s.panel.locator("#note-text").textContent()) ?? "";
  expect(note).toMatch(/^Anchor couldn't find the "Order checks" button on localhost/);
  const link = s.panel.getByRole("link", { name: "Email it to my helper" });
  await expect(link).toBeVisible();
  const href = (await link.getAttribute("href")) ?? "";
  const url = new URL(href);
  expect(url.protocol).toBe("mailto:");
  expect(decodeURIComponent(url.pathname)).toBe("helper@example.com");
  expect(url.searchParams.get("subject")).toBe("Anchor needs a hand");
  expect(url.searchParams.get("body")).toBe(note);
  expect(href).not.toMatch(PAGE_ONLY);
});

test("fix file: saved, everything removed, opened again: the same buttons and tasks; a bad file changes nothing", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(180_000);
  const t = taskSites.find((x) => x.id === "brightline");
  if (!t) throw new Error("brightline task missing");
  const site = await context.newPage();
  await site.goto(`${fixtureOrigin}/tasks/brightline/${t.start}`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-link", "Electric bill button");
  await goto(s, `${fixtureOrigin}/tasks/brightline/${t.start}`);
  await recordTask(s, t, t.task);
  type Saved = { anchor: { buttons: unknown[]; routes: unknown[] } };
  const before = JSON.parse(await storedJson(sw)) as Saved;

  const helper = await helperPage(context, extensionId);
  const [download] = await Promise.all([
    helper.waitForEvent("download"),
    helper.getByRole("link", { name: "Save a fix file" }).click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^anchor-fix-\d{4}-\d{2}-\d{2}\.json$/);
  const path = await download.path();
  const file = await readFile(path, "utf8");
  for (const v of typedValues) expect(file).not.toContain(v);
  expect(file).not.toContain('"health"');

  // The helper removes everything (as on a fresh computer).
  await openHelper(s);
  await s.panel.getByRole("button", { name: "Remove Electric bill button" }).click();
  await s.panel.getByRole("button", { name: `Remove ${t.task}` }).click();
  await expect
    .poll(async () => (JSON.parse(await storedJson(sw)) as Saved).anchor.buttons.length)
    .toBe(0);
  await expect
    .poll(async () => (JSON.parse(await storedJson(sw)) as Saved).anchor.routes.length)
    .toBe(0);

  // A file that isn't a fix file: refused, nothing changes.
  await helper.getByLabel("Open a fix file").setInputFiles({
    name: "notes.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify({ buttons: "all of them" })),
  });
  await expect(helper.getByRole("status")).toHaveText(
    "This file isn't an Anchor fix file. Nothing was changed.",
  );
  await expect(helper.getByRole("button", { name: "Use this file" })).toBeHidden();

  // The real file: what it will change is shown first, then the helper confirms.
  await helper.getByLabel("Open a fix file").setInputFiles(path);
  await expect(helper.locator("#import-text")).toHaveText(
    "This file has 1 buttons and 1 tasks. New: 1 buttons, 1 tasks. Replaced: 0 buttons, 0 tasks. Nothing else changes.",
  );
  await helper.getByRole("button", { name: "Use this file" }).click();
  await expect(helper.getByRole("status")).toHaveText(
    "Done. The buttons and tasks from the file are saved.",
  );
  const after = JSON.parse(await storedJson(sw)) as Saved;
  expect(after.anchor.buttons).toEqual(before.anchor.buttons);
  expect(after.anchor.routes).toEqual(before.anchor.routes);

  // The shelf and tasks are back in the panel.
  await goto(s, `${fixtureOrigin}/tasks/brightline/${t.start}`);
  await expect(s.panel.locator("#shelf")).toContainText("Electric bill button");
  await expect(s.panel.locator("#tasks")).toContainText(t.task);
  await expect(status(s)).toHaveText("Tap a button, and I'll show you where it is.");
});
