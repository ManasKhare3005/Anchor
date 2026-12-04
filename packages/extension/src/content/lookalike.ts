import { indexPage, match, registrableDomain, type Fingerprint } from "@anchor/matcher";
import { brandOf, nearMiss, skeleton, type NearMiss } from "../lookalike.ts";
import type { Store } from "../store.ts";
import { createHost, type Overlay } from "./overlay.ts";

/**
 * The look-alike warning on the page (M6). Warn only, never block (CLAUDE.md § M6):
 * the banner lets every click through except on its own Close button, hides nothing, and
 * "Show original" removes it like every other Anchor change (Hard Rule 4).
 */

export interface Warning extends NearMiss {
  /** This page's domain, ASCII as the address bar shows it ("xn--…" for other alphabets). */
  here: string;
}

function siteFingerprints(store: Store, site: string): Fingerprint[] {
  return [
    ...store.buttons.filter((b) => b.site === site),
    ...store.routes
      .filter((r) => r.site === site)
      .flatMap((r) => r.steps.flatMap((s) => s.fingerprint ?? [])),
  ];
}

/**
 * Does this page resemble the site? One of its saved buttons or task steps is found for sure (a
 * copied page), or its name is in the title or a main heading. "Fairly sure" is not enough: it
 * fires on any site with a similar button (another utility's "Pay a bill").
 */
export function resembles(doc: Document, store: Store, site: string): boolean {
  const brand = skeleton(brandOf(site));
  if (brand) {
    const text = [doc.title, ...[...doc.querySelectorAll("h1, header")].map((e) => e.textContent)]
      .join(" ")
      .slice(0, 5000);
    if (
      skeleton(text)
        .replace(/[^a-z0-9]+/g, "")
        .includes(brand.replace(/[^a-z0-9]+/g, ""))
    ) {
      return true;
    }
  }
  const fps = siteFingerprints(store, site);
  if (!fps.length || !doc.body) return false;
  const index = indexPage(doc);
  return fps.some((fp) => match(index, fp).tier === "sure");
}

/** Should this page carry a look-alike warning? Null when not. */
export function lookalikeWarning(doc: Document, store: Store): Warning | null {
  const href = doc.location.href;
  let host: string;
  try {
    host = new URL(href).hostname;
  } catch {
    return null;
  }
  const sites = [...store.buttons.map((b) => b.site), ...store.routes.map((r) => r.site)];
  const miss = nearMiss(host, sites, store.fineDomains);
  if (!miss) return null;
  // Look-alike letters from another alphabet are almost never innocent: warn regardless.
  if (miss.kind !== "letters" && !resembles(doc, store, miss.like)) return null;
  return { ...miss, here: registrableDomain(href) };
}

/** The warning's words, for the banner and the side panel. */
export function warningWords(w: Pick<Warning, "like" | "here">): string {
  return (
    `Careful: this is not the ${w.like} website you usually use. ` +
    `This one is ${w.here}. Please ask your helper before you type anything here.`
  );
}

const CSS = `
:host { all: initial; }
.lookalike {
  position: fixed;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: min(640px, calc(100vw - 24px));
  padding: 14px 18px;
  border: 4px solid #8a1c00;
  border-radius: 12px;
  background: #fff4e5;
  color: #111111;
  font: 20px/1.4 system-ui, sans-serif;
  pointer-events: none;
}
.lookalike p { margin: 0 0 10px; }
.lookalike strong { color: #8a1c00; }
.lookalike button {
  pointer-events: auto;
  min-height: 44px;
  min-width: 44px;
  padding: 6px 16px;
  border: 2px solid #111111;
  border-radius: 8px;
  background: #ffffff;
  color: #111111;
  font: inherit;
  cursor: pointer;
}
.lookalike button:focus-visible { outline: 3px solid #0b57d0; outline-offset: 2px; }
@media (forced-colors: active) {
  .lookalike, .lookalike button { border-color: CanvasText; background: Canvas; color: CanvasText; }
  .lookalike strong { color: CanvasText; }
}
`;

let overlay: Overlay | null = null;
let closed = false;

export function isWarningShown(): boolean {
  return overlay !== null && overlay.host.isConnected;
}

/** Show the banner (once; after Close it stays closed until the next page load). */
export function showLookalike(doc: Document, w: Warning): void {
  if (closed || isWarningShown()) return;
  overlay = createHost(doc, "lookalike", CSS);
  const box = doc.createElement("div");
  box.className = "lookalike";
  // Said once by screen readers; nothing blinks or times out.
  box.setAttribute("role", "alert");
  const p = doc.createElement("p");
  const strong = doc.createElement("strong");
  strong.textContent = "Careful: ";
  p.append(strong, doc.createTextNode(warningWords(w).replace(/^Careful: /, "")));
  const close = doc.createElement("button");
  close.type = "button";
  close.textContent = "Close";
  close.addEventListener("click", () => {
    closed = true;
    hideLookalike();
  });
  box.append(p, close);
  overlay.root.append(box);
}

export function hideLookalike(): void {
  overlay?.host.remove();
  overlay = null;
}
