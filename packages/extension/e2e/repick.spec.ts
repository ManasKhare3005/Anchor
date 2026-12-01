import { expect, test } from "./fixtures.ts";
import {
  goto,
  openHelper,
  openShelf,
  remember,
  ring,
  ringIsOn,
  shelfNames,
  status,
  tap,
} from "./panel.ts";
import { act, recordTask, storedJson, taskSites, typedValues } from "./tasks.ts";

/**
 * M5 task 3: the helper picks a lost button or task step again. The button keeps its name and its
 * place on the shelf; the step keeps its place in the task. Afterwards it is found for sure.
 */

const CHANGED = "This website changed. Let's ask your helper.";
const LOST = "This step changed. Let's ask your helper.";
const IN_MENU = "It's inside a menu. Open the menu, and I'll show you.";

test("a lost button is picked again: same name, same place, found for sure", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  const base = `${fixtureOrigin}/sites/riverbank`;
  const site = await context.newPage();
  await site.goto(`${base}/v1/home.html`);
  const s = await openShelf(context, sw, extensionId, site);
  await remember(s, "#paybill-btn", "Pay the light bill");
  await remember(s, "#transfer-btn", "Move money");
  await remember(s, "#atm-link", "Cash machine");
  const idsBefore = (
    JSON.parse(await storedJson(sw)) as { anchor: { buttons: { id: string }[] } }
  ).anchor.buttons.map((b) => b.id);

  await goto(s, `${base}/v2/home.html`);
  expect(await tap(s, "Move money")).toBe(CHANGED);

  await openHelper(s);
  await s.panel.getByRole("button", { name: "Pick Move money again" }).click();
  await expect(status(s)).toHaveText("Now click the button on the page.");
  await site.locator('.tiles a[href="/payments/move"]').click();
  await expect(status(s)).toHaveText("Saved. Anchor will look for the button you picked.");
  // Picking swallowed the click: the site didn't navigate.
  expect(site.url()).toBe(`${base}/v2/home.html`);

  expect(await shelfNames(s)).toEqual(["Pay the light bill", "Move money", "Cash machine"]);
  const idsAfter = (
    JSON.parse(await storedJson(sw)) as { anchor: { buttons: { id: string }[] } }
  ).anchor.buttons.map((b) => b.id);
  expect(idsAfter).toEqual(idsBefore);
  expect(await tap(s, "Move money")).toBe("Here it is. It's circled on the page.");
  expect(await ringIsOn(site, ['.tiles a[href="/payments/move"]'])).toBe(true);
});

test("a lost task step is picked again during the task, and the task carries on", async ({
  context,
  serviceWorker: sw,
  extensionId,
  fixtureOrigin,
}) => {
  test.setTimeout(180_000);
  const t = taskSites.find((x) => x.id === "riverbank");
  if (!t) throw new Error("riverbank task missing");
  const base = `${fixtureOrigin}/tasks/${t.id}`;
  const tab = await context.newPage();
  await tab.goto(`${base}/${t.start}`);
  const s = await openShelf(context, sw, extensionId, tab);
  await recordTask(s, t, t.task);
  await goto(s, `${base}/${t.v2start}`);
  await s.panel.locator("#tasks").getByRole("button", { name: t.task }).click();

  let repicked = -1;
  for (const [i, step] of t.steps.entries()) {
    await expect(s.panel.locator("#guide-progress")).toHaveText(
      `Step ${i + 1} of ${t.steps.length}`,
    );
    await expect(status(s)).not.toHaveText("Looking…");
    let message = (await status(s).textContent()) ?? "";
    if (message === IN_MENU) {
      await tab.locator("details:not([open]) > summary").first().click();
      await expect.poll(() => ringIsOn(tab, step.v2)).toBe(true);
      message = (await status(s).textContent()) ?? "";
    }
    const sel = step.v2[0];
    if (!sel) throw new Error("every riverbank step exists on v2");
    if (message === LOST && repicked < 0) {
      // The helper picks the step on the page; the guide shows it straight away.
      await expect(s.panel.getByRole("button", { name: "Pick this step again" })).toBeVisible();
      await s.panel.getByRole("button", { name: "Pick this step again" }).click();
      await expect(status(s)).toHaveText("Now click the button on the page.");
      const url = tab.url();
      await tab.locator(sel).first().click();
      await expect(status(s)).toHaveText(/^Saved\. Let's carry on with the task\./);
      expect(tab.url()).toBe(url);
      await expect.poll(() => ringIsOn(tab, step.v2)).toBe(true);
      await expect(s.panel.getByRole("button", { name: "Pick this step again" })).toBeHidden();
      repicked = i;
    }
    const box = await ring(tab);
    if (box) expect(await ringIsOn(tab, step.v2), `step ${i + 1}`).toBe(true);
    const url = tab.url();
    await act(tab, step, sel);
    if (step.action === "fill" || !box) await s.panel.getByRole("button", { name: "Next" }).click();
    const next = t.steps[i + 1];
    if (next && next.page !== step.page) await tab.waitForURL((u) => u.href !== url);
  }
  expect(repicked).toBeGreaterThanOrEqual(0);
  await expect(status(s)).toHaveText("All done. You finished the task.");

  // The task now has the new step in the same place, and nothing typed was stored.
  const json = await storedJson(sw);
  for (const v of typedValues) expect(json).not.toContain(v);
  const route = (
    JSON.parse(json) as {
      anchor: { routes: { steps: { fingerprint?: { signals: { neighborText: object } } }[] }[] };
    }
  ).anchor.routes[0];
  expect(route?.steps).toHaveLength(t.steps.length);
});
