import { pagePatternOf, registrableDomain } from "@anchor/matcher";
import {
  ContentRequestSchema,
  type ContentRequest,
  isPing,
  type PageEvent,
  type PingReply,
  type WhereReply,
} from "../src/messages.ts";
import { adaptFromStore, adaptPause, adaptShow } from "../src/content/adapt/run.ts";
import { pageReport } from "../src/content/check.ts";
import { watchSoftNavigation } from "../src/content/soft-nav.ts";
import { removeOverlay } from "../src/content/overlay.ts";
import { startPicking, stopPicking } from "../src/content/pick.ts";
import { guide, stopGuiding } from "../src/content/guide.ts";
import { point, stopPointing } from "../src/content/point.ts";
import { startRecording, stopRecording } from "../src/content/record.ts";
import { STORE_KEY, parseStore, type Store } from "../src/store.ts";

// Restricted to fixture origins for now; widened per site later.
// Hard Rule 4: everything Anchor shows lives in Shadow DOM hosts marked data-anchor, Adapt's
// styles in one marked <style>, and "Show original" removes all of it.
// document_start: Adapt's stylesheet lands before the first paint, so the page doesn't jump.
export default defineContentScript({
  matches: ["http://localhost/*", "http://127.0.0.1/*"],
  runAt: "document_start",
  main() {
    const send = (event: PageEvent) => void browser.runtime.sendMessage(event).catch(() => {});

    // The page check (M5): after the page has settled, for the helper page and the fingerprint
    // self-update. Once per address: once per load, and again when a single-page app moves to
    // another address without loading. Reads the page; changes nothing on it.
    // One visit id per load: in-app moves are the same visit, so they never count as the second
    // visit a redesign needs (CLAUDE.md § Matching approach).
    const visitId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    let latest: Store | null = null;
    let checkedHref: string | null = null;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (!latest || document.readyState !== "complete" || checkedHref === location.href) return;
      checkedHref = location.href;
      clearTimeout(retry);
      const href = location.href;
      // Nothing at all found may mean the screen is still drawing (a "Loading…" placeholder):
      // look again a few times before reporting, so a slow screen isn't reported as lost.
      const attempt = (left: number) => {
        if (!latest || location.href !== href) return;
        const report = pageReport(document, latest, visitId);
        if (report && left > 0 && report.items.every((i) => i.status === "missing")) {
          retry = setTimeout(() => attempt(left - 1), 1000);
          return;
        }
        if (report) void browser.runtime.sendMessage(report).catch(() => {});
      };
      attempt(2);
    };
    window.addEventListener("load", () => setTimeout(check, 800), { once: true });
    watchSoftNavigation(window, () => location.href, check);

    const readStore = async () => {
      const parsed = parseStore((await browser.storage.local.get(STORE_KEY))[STORE_KEY]);
      adaptFromStore(document, parsed.ok ? parsed.store : null);
      latest = parsed.ok ? parsed.store : null;
      if (document.readyState === "complete") setTimeout(check, 800);
    };
    void readStore();
    browser.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && STORE_KEY in changes) void readStore();
    });

    // Everything else works on the page itself: wait until it has been parsed.
    const ready = new Promise<void>((ok) => {
      if (document.readyState !== "loading") ok();
      else document.addEventListener("DOMContentLoaded", () => ok(), { once: true });
    });

    browser.runtime.onMessage.addListener((message: unknown) => {
      if (isPing(message)) {
        const reply: PingReply = { ok: true };
        return Promise.resolve(reply);
      }
      const req = ContentRequestSchema.safeParse(message);
      if (!req.success) return undefined;
      return ready.then(() => handle(req.data));
    });

    function handle(r: ContentRequest): unknown {
      switch (r.type) {
        case "anchor:where": {
          const reply: WhereReply = {
            site: registrableDomain(location.href),
            pagePattern: pagePatternOf(location.href),
          };
          return Promise.resolve(reply);
        }
        case "anchor:pick-start":
          stopPointing();
          stopGuiding();
          startPicking(document, {
            onPicked: (fingerprint) => send({ type: "anchor:picked", fingerprint }),
            onCancelled: () => send({ type: "anchor:pick-cancelled" }),
          });
          return Promise.resolve({ ok: true });
        case "anchor:pick-stop":
          stopPicking();
          return Promise.resolve({ ok: true });
        case "anchor:find":
          stopPicking();
          stopGuiding();
          return Promise.resolve(point(document, r.fingerprint, r.siteButtons));
        case "anchor:guide-step":
          stopPicking();
          stopPointing();
          stopRecording();
          return Promise.resolve(guide(document, r, send));
        case "anchor:guide-stop":
          stopGuiding();
          removeOverlay();
          return Promise.resolve({ ok: true });
        case "anchor:record-start":
          stopPicking();
          stopPointing();
          stopGuiding();
          startRecording(document, r.afterInput, (step) => send({ type: "anchor:recorded", step }));
          return Promise.resolve({ ok: true });
        case "anchor:record-stop":
          stopRecording();
          return Promise.resolve({ ok: true });
        case "anchor:show-original":
          stopPicking();
          stopPointing();
          stopRecording();
          stopGuiding();
          removeOverlay();
          adaptPause();
          return Promise.resolve({ ok: true });
        case "anchor:adapt-show":
          adaptShow(document, r.settings);
          return Promise.resolve({ ok: true });
        default:
          return undefined;
      }
    }
  },
});
