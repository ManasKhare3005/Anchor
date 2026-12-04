import "../sidepanel/style.css";
import type { Fingerprint } from "@anchor/matcher";
import { exportFix, parseFix, planImport, type FixFile } from "../../src/fixfile.ts";
import { brokenSteps, type ItemHealth, type SiteHealth } from "../../src/health.ts";
import type { ShelfReply, ShelfRequest } from "../../src/messages.ts";
import { readNameField } from "../../src/panel/name-field.ts";
import { labelOf } from "../../src/route.ts";
import {
  STORE_KEY,
  displayName,
  parseStore,
  type LookalikeSeen,
  type Store,
} from "../../src/store.ts";

/**
 * The helper page (M5). Details for the helper: what changed on each site, what couldn't be
 * found, which tasks broke, with the matcher's reasons. Never page content or anything typed:
 * only what Anchor already stores (labels, names, states, scores, the matcher's fixed reasons).
 */

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const status = $<HTMLParagraphElement>("status");
const sitesBox = $<HTMLDivElement>("sites");
const lookalikeBox = $<HTMLDivElement>("lookalikes");
const emailForm = $<HTMLFormElement>("email-form");
const emailInput = $<HTMLInputElement>("email");
const exportLink = $<HTMLAnchorElement>("export");
const importInput = $<HTMLInputElement>("import");
const importPlan = $<HTMLDivElement>("import-plan");
const importText = $<HTMLParagraphElement>("import-text");

let store: Store | null = null;
let pendingFix: FixFile | null = null;
let exportUrl = "";

function say(text: string): void {
  status.textContent = text;
}

function day(iso: string): string {
  return iso.slice(0, 10);
}

async function toStore(message: ShelfRequest): Promise<ShelfReply> {
  try {
    return (await browser.runtime.sendMessage(message)) as ShelfReply;
  } catch {
    return { ok: false, error: "no reply" };
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  text = "",
  className = "",
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text) e.textContent = text;
  if (className) e.className = className;
  return e;
}

/** The site's state in plain words. */
function stateWords(h: SiteHealth | undefined): string {
  if (!h) return "Not checked yet. It is checked each time the website is opened.";
  const when = `Last checked ${day(h.checkedAt)}.`;
  if (h.redesignAt) {
    return `Redesigned (confirmed on two visits, ${day(h.redesignAt)}). Buttons found for sure in their new form were updated. ${when}`;
  }
  switch (h.state) {
    case "normal":
      return `Looks as expected. ${when}`;
    case "redesign":
      return `May have been redesigned. Anchor checks again on the next visit before saying so. ${when}`;
    case "local-change":
      return `Something changed: most buttons are where they were, some are not. ${when}`;
    case "logged-out":
      return `Looked signed out on the last visit, so nothing was judged. ${when}`;
    default:
      return `Not enough was found to tell what happened. ${when}`;
  }
}

function itemWords(i: ItemHealth | undefined): string {
  if (!i) return "Not checked yet";
  if (i.status === "found") return "Found";
  if (i.status === "changed")
    return i.tier === "sure" ? "Found, looks different" : "Probably found, looks different";
  return "Not found";
}

function details(i: ItemHealth | undefined): string {
  if (!i) return "";
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return `${i.tier}, score ${pct(i.score)}, gap ${pct(i.gap)}. ${i.reasons.join(" ")}`;
}

function buttonLabel(fp: Fingerprint): string {
  const site = labelOf(fp);
  const mine = displayName(fp);
  return mine !== site && fp.personalName ? `${mine} (the website calls it "${site}")` : mine;
}

function renderSite(s: Store, site: string): HTMLElement {
  const h = s.health[site];
  const box = el("section", "", "site");
  box.setAttribute("aria-label", site);
  box.append(el("h3", site), el("p", stateWords(h), "state"));

  const buttons = s.buttons.filter((b) => b.site === site);
  if (buttons.length) {
    const table = el("table");
    table.setAttribute("aria-label", `Buttons on ${site}`);
    const head = el("tr");
    head.append(el("th", "Button"), el("th", "Last check"), el("th", "Matcher's reasons"));
    table.append(head);
    for (const b of buttons) {
      const i = h?.items[b.id];
      const tr = el("tr");
      tr.append(
        el("td", buttonLabel(b)),
        el("td", itemWords(i), i?.status === "lost" ? "lost" : ""),
        el("td", details(i), "reasons"),
      );
      table.append(tr);
    }
    box.append(el("h4", "Buttons"), table);
  }

  const routes = s.routes.filter((r) => r.site === site);
  if (routes.length) {
    const broken = new Map(brokenSteps(s, site).map((b) => [b.route.id, b.steps]));
    const list = el("ul");
    list.setAttribute("aria-label", `Tasks on ${site}`);
    for (const r of routes) {
      const li = el("li");
      const lost = broken.get(r.id) ?? [];
      if (!lost.length) {
        li.textContent = `${r.name}: no step reported lost.`;
      } else {
        li.append(el("span", `${r.name}: broken.`, "lost"));
        const steps = el("ul");
        for (const n of lost) {
          const step = r.steps[n];
          const fp = step?.fingerprint;
          if (!fp) continue;
          steps.append(
            el("li", `Step ${n + 1} ("${labelOf(fp)}") not found. ${details(h?.items[fp.id])}`),
          );
        }
        li.append(steps);
      }
      list.append(li);
    }
    box.append(el("h4", "Tasks"), list);
  }
  return box;
}

const WHY: Record<LookalikeSeen["kind"], string> = {
  letters: "it uses letters from another alphabet that look the same",
  ending: "it has the same name with a different ending",
  spelling: "it is spelled almost the same",
  brand: "it has the website's name inside a different address",
};

function renderLookalikes(s: Store): void {
  const entries = Object.entries(s.lookalikes).sort(([, a], [, b]) =>
    b.lastSeen.localeCompare(a.lastSeen),
  );
  if (!entries.length) {
    lookalikeBox.replaceChildren(el("p", "None so far."));
    return;
  }
  const list = el("ul");
  list.setAttribute("aria-label", "Websites that looked like yours");
  for (const [domain, seen] of entries) {
    const li = el("li");
    li.append(
      el(
        "span",
        `${domain} looked like ${seen.like}: ${WHY[seen.kind]}. ` +
          `Warned ${seen.count} ${seen.count === 1 ? "time" : "times"}, ` +
          `first ${day(seen.firstSeen)}, last ${day(seen.lastSeen)}.`,
      ),
    );
    const fine = el("button", "This website is fine");
    fine.type = "button";
    fine.setAttribute("aria-label", `${domain} is fine`);
    fine.addEventListener("click", () => {
      void (async () => {
        const r = await toStore({ type: "anchor:shelf-lookalike-fine", domain });
        say(
          r.ok
            ? `Done. Anchor won't warn on ${domain} again.`
            : "Something went wrong. Nothing was changed.",
        );
      })();
    });
    li.append(" ", fine);
    list.append(li);
  }
  lookalikeBox.replaceChildren(list);
}

function render(): void {
  const s = store;
  if (!s) return;
  renderLookalikes(s);
  const sites = [
    ...new Set([
      ...s.buttons.map((b) => b.site),
      ...s.routes.map((r) => r.site),
      ...Object.keys(s.health),
    ]),
  ].sort();
  sitesBox.replaceChildren(
    ...(sites.length
      ? sites.map((site) => renderSite(s, site))
      : [el("p", "No buttons or tasks saved yet.")]),
  );
  if (document.activeElement !== emailInput) emailInput.defaultValue = s.helperEmail;
  if (!emailForm.contains(document.activeElement)) emailForm.reset();

  // The fix file link always holds the current buttons and tasks.
  if (exportUrl) URL.revokeObjectURL(exportUrl);
  const now = new Date().toISOString();
  const blob = new Blob([JSON.stringify(exportFix(s, now), null, 2)], {
    type: "application/json",
  });
  exportUrl = URL.createObjectURL(blob);
  exportLink.href = exportUrl;
  exportLink.download = `anchor-fix-${day(now)}.json`;
}

async function load(): Promise<void> {
  const parsed = parseStore((await browser.storage.local.get(STORE_KEY))[STORE_KEY]);
  if (!parsed.ok) {
    store = null;
    say("Anchor's saved data couldn't be read. Nothing was changed.");
    return;
  }
  store = parsed.store;
  render();
}

emailForm.addEventListener("submit", (e) => {
  e.preventDefault();
  void (async () => {
    const r = await toStore({
      type: "anchor:shelf-helper-email",
      email: readNameField(emailInput).trim(),
    });
    say(r.ok ? "Saved." : "That doesn't look like an email address. Nothing was changed.");
  })();
});

importInput.addEventListener("change", () => {
  void (async () => {
    importPlan.hidden = true;
    pendingFix = null;
    const file = importInput.files?.[0];
    if (!file || !store) return;
    const parsed = parseFix(await file.text());
    if (!parsed.ok) {
      say("This file isn't an Anchor fix file. Nothing was changed.");
      return;
    }
    const p = planImport(store, parsed.fix);
    pendingFix = parsed.fix;
    importText.textContent =
      `This file has ${parsed.fix.buttons.length} buttons and ${parsed.fix.routes.length} tasks. ` +
      `New: ${p.buttonsAdded} buttons, ${p.tasksAdded} tasks. ` +
      `Replaced: ${p.buttonsUpdated} buttons, ${p.tasksUpdated} tasks. Nothing else changes.`;
    importPlan.hidden = false;
    say("Check what the file will change, then choose.");
  })();
});

$<HTMLButtonElement>("import-use").addEventListener("click", () => {
  const fix = pendingFix;
  if (!fix) return;
  void (async () => {
    const r = await toStore({ type: "anchor:shelf-import", fix });
    pendingFix = null;
    importPlan.hidden = true;
    say(
      r.ok
        ? "Done. The buttons and tasks from the file are saved."
        : "Something went wrong. Nothing was changed.",
    );
  })();
});

$<HTMLButtonElement>("import-cancel").addEventListener("click", () => {
  pendingFix = null;
  importPlan.hidden = true;
  say("Nothing was changed.");
});

browser.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && STORE_KEY in changes) void load();
});

void load();
