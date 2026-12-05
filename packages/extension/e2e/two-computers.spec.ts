import { readFile } from "node:fs/promises";
import { answerSetup, expect, launchBrowser, test, workerOf } from "./fixtures.ts";
import { goto, openShelf, remember, ringIsOn, status, tap } from "./panel.ts";
import { recordTask, storedJson, taskSites } from "./tasks.ts";

/**
 * M7: the fix file between two computers. The person's browser and the helper's are separate
 * profiles that share nothing (no servers, Hard Rule 6): the file is the only link. Built on one,
 * opened on a fresh other, and used there: the button is found and the task is listed.
 */

test("a fix file made on one computer works on a fresh second one", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(240_000);
  const t = taskSites.find((x) => x.id === "brightline");
  if (!t) throw new Error("brightline task missing");
  const start = `${fixtureOrigin}/tasks/brightline/${t.start}`;

  // Computer 1: the person's. A button and a task, then a fix file.
  const site = await context.newPage();
  await site.goto(start);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-link", "Electric bill button");
  await goto(s, start);
  await recordTask(s, t, t.task);
  const helper1 = await context.newPage();
  await helper1.goto(`chrome-extension://${extensionId}/helper.html`);
  const [download] = await Promise.all([
    helper1.waitForEvent("download"),
    helper1.getByRole("link", { name: "Save a fix file" }).click(),
  ]);
  const path = await download.path();
  const file = await readFile(path, "utf8");
  // Nothing tied to this computer's copy of Anchor.
  expect(file).not.toContain(extensionId);
  expect(file).not.toContain("chrome-extension:");
  type Saved = { anchor: { buttons: unknown[]; routes: unknown[] } };
  const made = JSON.parse(await storedJson(sw)) as Saved;

  // Computer 2: the helper's, fresh. Nothing saved until the file is opened.
  const other = await launchBrowser();
  try {
    const sw2 = await workerOf(other);
    await answerSetup(sw2);
    const id2 = new URL(sw2.url()).host;
    const helper2 = await other.newPage();
    await helper2.goto(`chrome-extension://${id2}/helper.html`);
    await helper2.getByLabel("Open a fix file").setInputFiles(path);
    await expect(helper2.locator("#import-text")).toHaveText(
      "This file has 1 buttons and 1 tasks. New: 1 buttons, 1 tasks. Replaced: 0 buttons, 0 tasks. Nothing else changes.",
    );
    await helper2.getByRole("button", { name: "Use this file" }).click();
    await expect(helper2.getByRole("status")).toHaveText(
      "Done. The buttons and tasks from the file are saved.",
    );
    const got = JSON.parse(await storedJson(sw2)) as Saved;
    expect(got.anchor.buttons).toEqual(made.anchor.buttons);
    expect(got.anchor.routes).toEqual(made.anchor.routes);

    // And it works there: the button is found and shown; the task is ready.
    const site2 = await other.newPage();
    await site2.goto(start);
    const s2 = await openShelf(other, sw2, id2, site2);
    await expect(s2.panel.locator("#shelf")).toContainText("Electric bill button");
    await expect(s2.panel.locator("#tasks")).toContainText(t.task);
    await tap(s2, "Electric bill button");
    await expect(status(s2)).not.toHaveText(/helper/);
    expect(await ringIsOn(site2, ["#paybill-link"])).toBe(true);
  } finally {
    await other.close();
  }
});
