import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page, Worker } from "@playwright/test";
import { ALL_OFF, ALL_ON, setAdapt } from "./adapt.ts";
import { expect, test } from "./fixtures.ts";
import { sendToTab } from "./helpers.ts";
import { openHelper, openShelf, ring, shelfNames, status, type Shelf } from "./panel.ts";

/**
 * Live websites (opt-in: `npm run test:live`; never part of `npm run check` or `test:e2e`).
 *
 * Public pages only: the home pages of the benchmark sites, never signed in, nothing typed
 * (CLAUDE.md: never real accounts). The test browser makes the requests; Anchor itself makes none.
 *
 * One browser visits every site in turn, like a person who uses them all. On each:
 * 1. nothing saved yet: the page is untouched and the script is alive;
 * 2. the helper saves a header button; after a reload, tapping it rings the same button;
 * 3. again with Adapt at its largest;
 * 4. Show original removes everything;
 * 5. no look-alike warning, although every earlier site has a saved button.
 * Sites that block automated browsers are reported as blocked, not failed.
 */

const here = dirname(fileURLToPath(import.meta.url));
/** `ANCHOR_LIVE_ONLY=target,usps` runs only those. */
const only = process.env.ANCHOR_LIVE_ONLY?.split(",");
const SITES = (
  JSON.parse(readFileSync(resolve(here, "../../../benchmark/sites.json"), "utf8")) as {
    sites: { id: string; url: string; category: string }[];
  }
).sites.filter((s) => !only || only.includes(s.id));

type LiveShelf = Shelf & { sw: Worker };

interface Row {
  id: string;
  category: string;
  outcome: "ok" | "blocked" | "problem";
  untouched?: boolean;
  picked?: string;
  found?: string;
  foundAdapt?: string;
  original?: boolean;
  warning?: boolean;
  note?: string;
}

const TIER: [RegExp, string][] = [
  [/^Here it is/, "sure"],
  [/^I think it's this one/, "fairly"],
  [/^It's inside a menu/, "in menu"],
  [/^You may need to sign in/, "signed out?"],
  [/^This website changed/, "asked"],
  [/^The page changed/, "page gone"],
];

function tierOf(text: string): string {
  return TIER.find(([re]) => re.test(text))?.[1] ?? `other: ${text.slice(0, 40)}`;
}

/** A visible header or navigation button with a short label, and a path to find it again. */
async function chooseButton(site: Page): Promise<{ path: string; label: string } | null> {
  return site.evaluate(() => {
    const visible = (el: Element) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      // Really on top at its centre: what a person would click (not under a sticky banner).
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return (
        hit !== null &&
        (hit === el || el.contains(hit)) &&
        r.width > 20 &&
        r.height > 10 &&
        r.top >= 0 &&
        r.bottom <= innerHeight &&
        cs.visibility !== "hidden" &&
        cs.display !== "none"
      );
    };
    const label = (el: Element) => (el.textContent ?? "").replace(/\s+/g, " ").trim();
    const ok = (el: Element) => visible(el) && label(el).length >= 3 && label(el).length <= 30;
    const inHeader = [
      ...document.querySelectorAll(
        "header a[href], header button, nav a[href], [role='banner'] a[href], [role='navigation'] a[href]",
      ),
    ].filter(ok);
    const any = [...document.querySelectorAll("a[href], button")].filter(ok);
    const pref =
      /help|store|locat|deal|pharmac|track|order|contact|find|cart|account|benefit|form/i;
    const el =
      inHeader.find((e) => pref.test(label(e))) ??
      inHeader[0] ??
      any.find((e) => pref.test(label(e))) ??
      any[0];
    if (!el) return null;
    const parts: string[] = [];
    for (let e: Element | null = el; e && e !== document.documentElement; e = e.parentElement) {
      let i = 1;
      for (let s = e.previousElementSibling; s; s = s.previousElementSibling) {
        if (s.tagName === e.tagName) i++;
      }
      parts.unshift(`${e.tagName.toLowerCase()}:nth-of-type(${i})`);
    }
    return { path: `html > ${parts.join(" > ")}`, label: label(el) };
  });
}

/** The label of the button under the ring's centre, or null without a ring. */
async function ringedLabel(site: Page): Promise<string | null> {
  const box = await ring(site);
  if (!box) return null;
  return site.evaluate((b) => {
    const host = document.querySelector("[data-anchor='']") as HTMLElement | null;
    const was = host?.style.display ?? "";
    if (host) host.style.display = "none";
    const el = document.elementFromPoint((b.left + b.right) / 2, (b.top + b.bottom) / 2);
    if (host) host.style.display = was;
    const target = el?.closest("a, button, [role='button'], [role='link']") ?? el;
    return (target?.textContent ?? "").replace(/\s+/g, " ").trim();
  }, box);
}

async function load(site: Page, url: string): Promise<string | null> {
  const res = await site.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
  await site.waitForLoadState("load", { timeout: 20_000 }).catch(() => {});
  await site.waitForTimeout(2500); // the page settles; Anchor's checks run 800 ms after load
  const title = await site.title();
  if (!res || res.status() >= 400) return `HTTP ${res?.status() ?? "none"}`;
  if (/access denied|robot|captcha|blocked|just a moment|are you a human|pardon our/i.test(title)) {
    return `blocked page: "${title.slice(0, 50)}"`;
  }
  const captcha = await site
    .locator("iframe[id*='captcha' i], iframe[src*='captcha' i], [id*='px-captcha' i]")
    .count();
  if (captcha) return "bot check (captcha) shown to the automated browser";
  return null;
}

async function tap(s: Shelf, name: string): Promise<string> {
  await s.panel.locator("#shelf").getByRole("button", { name, exact: true }).click();
  await expect(status(s)).not.toHaveText("Looking…", { timeout: 15_000 });
  return (await status(s).textContent()) ?? "";
}

async function visit(s: LiveShelf, row: Row, url: string): Promise<void> {
  const blocked = await load(s.site, url);
  if (blocked) {
    row.outcome = "blocked";
    row.note = blocked;
    return;
  }

  // 1 and 5: nothing of this site saved; earlier sites' buttons are.
  row.untouched =
    (await s.site.locator("[data-anchor]:not([data-anchor='lookalike'])").count()) === 0;
  row.warning = (await s.site.locator("[data-anchor='lookalike']").count()) > 0;

  // 2: the helper saves a header button.
  let choice = await chooseButton(s.site);
  if (!choice) {
    // A popup may cover the page: the person would close it (Escape), never Anchor.
    await s.site.keyboard.press("Escape");
    await s.site.waitForTimeout(1000);
    choice = await chooseButton(s.site);
  }
  if (!choice) {
    const cover = await s.site.evaluate(() => {
      const el = document.elementFromPoint(innerWidth / 2, innerHeight / 3);
      return el ? `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ""}` : "nothing";
    });
    row.outcome = "problem";
    row.note = `no uncovered button to save (on top: ${cover})`;
    return;
  }
  row.picked = choice.label;
  const name = `Live ${row.id}`;
  await openHelper(s);
  await s.panel.getByRole("button", { name: "Remember a button" }).click();
  await expect(status(s)).toHaveText("Now click the button on the page.");
  const before = s.site.url();
  // A real mouse click where the person would click: whatever is on top there gets it.
  const box = await s.site.locator(choice.path).first().boundingBox();
  if (!box) throw new Error("the chosen button disappeared");
  await s.site.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  const field = s.panel.getByLabel("What should this button be called?");
  await expect(field).toBeVisible({ timeout: 10_000 });
  if (s.site.url() !== before) row.note = "page moved during picking";
  await field.fill(name);
  await s.panel.getByRole("button", { name: "Save", exact: true }).click();
  await expect(status(s)).toHaveText("Saved.");
  await expect.poll(async () => (await shelfNames(s)).includes(name)).toBe(true);

  // After a reload: is it found, and is the ring on the same button?
  const check = async () => {
    if (await load(s.site, url)) return "blocked on reload";
    await expect(status(s)).not.toHaveText("Anchor is getting ready.");
    const tier = tierOf(await tap(s, name));
    if (tier !== "sure" && tier !== "fairly") return tier;
    const ringed = await ringedLabel(s.site);
    return ringed === choice.label ? `${tier}, ring on it` : `${tier}, ring on "${ringed}"`;
  };
  row.found = await check();
  // 3: with Adapt at its largest (bigger text can switch a site's layout).
  const { sw, tabId } = s;
  await setAdapt(sw, ALL_ON);
  row.foundAdapt = await check();
  await expect(s.site.locator("style[data-anchor='adapt']")).toHaveCount(1);
  // 4: Show original.
  await sendToTab(sw, tabId, { type: "anchor:show-original" });
  row.original = (await s.site.locator("[data-anchor]").count()) === 0;
  await setAdapt(sw, ALL_OFF);
  row.warning ||= (await s.site.locator("[data-anchor='lookalike']").count()) > 0;
  row.outcome = !(row.untouched && row.original && !row.warning)
    ? "problem"
    : row.found === "blocked on reload" || row.foundAdapt === "blocked on reload"
      ? "blocked"
      : "ok";
}

function report(rows: Row[], browser: string): string {
  const head =
    "| Site | Kind | Outcome | Untouched with nothing saved | Saved button | Found after reload | Found with Adapt | Show original | Look-alike warning | Note |\n" +
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |\n";
  const yn = (b?: boolean) => (b === undefined ? "" : b ? "yes" : "**no**");
  const body = rows
    .map(
      (r) =>
        `| ${r.id} | ${r.category} | ${r.outcome} | ${yn(r.untouched)} | ${r.picked ?? ""} | ${r.found ?? ""} | ${r.foundAdapt ?? ""} | ${yn(r.original)} | ${r.warning === undefined ? "" : r.warning ? "**yes**" : "none"} | ${r.note ?? ""} |`,
    )
    .join("\n");
  const count = (o: Row["outcome"]) => rows.filter((r) => r.outcome === o).length;
  return (
    `# Live website report\n\nGenerated by \`npm run test:live\` on ${new Date().toISOString().slice(0, 10)} ` +
    `in ${browser}. Do not edit by hand.\n\n` +
    "Public home pages of the benchmark sites, never signed in, nothing typed. One browser visits " +
    "them in turn; each saves one header button, so later sites are also checked for false " +
    "look-alike warnings against all earlier ones. Live pages change daily: this is a snapshot.\n\n" +
    `Sites: ${rows.length}. OK: ${count("ok")}. Blocked automated browsers: ${count("blocked")}. ` +
    `Problems: ${count("problem")}.\n\n${head}${body}\n`
  );
}

test("live tour of the benchmark sites' public home pages", async ({
  context,
  serviceWorker: sw,
  extensionId,
}) => {
  test.setTimeout(SITES.length * 150_000);
  const rows: Row[] = [];
  const site = await context.newPage();
  await site.goto("about:blank");
  let shelf: LiveShelf | null = null;
  try {
    for (const s of SITES) {
      const row: Row = { id: s.id, category: s.category, outcome: "problem" };
      rows.push(row);
      try {
        // A real page first, so the panel can be pinned to the tab.
        if (!shelf) {
          const blocked = await load(site, s.url);
          shelf = { ...(await openShelf(context, sw, extensionId, site)), sw };
          if (blocked) {
            row.outcome = "blocked";
            row.note = blocked;
            continue;
          }
        }
        await visit(shelf, row, s.url);
      } catch (e) {
        row.outcome = "problem";
        const why = String(e)
          .split("\n")
          .filter((l) => /Error|intercepts|waiting|not (visible|stable|enabled)|outside/.test(l))
          .slice(-3)
          .join(" / ");
        row.note = `${row.note ? `${row.note}; ` : ""}${why.replace(/\s+/g, " ").slice(0, 300)}`;
        await setAdapt(sw, ALL_OFF).catch(() => {});
      }
      console.log(`${s.id}: ${JSON.stringify(row)}`);
    }
  } finally {
    const version = context.browser()?.version() ?? "Chromium";
    writeFileSync(resolve(here, "../../../docs/live-report.md"), report(rows, version));
  }
  // Problems are for reading in the report; only these would be Anchor breaking a page.
  expect(rows.filter((r) => r.untouched === false).map((r) => r.id)).toEqual([]);
  expect(rows.filter((r) => r.original === false).map((r) => r.id)).toEqual([]);
  expect(rows.filter((r) => r.warning).map((r) => r.id)).toEqual([]);
});
