import { registrableDomain } from "@anchor/matcher";
import { importFix } from "./fixfile.ts";
import { SeenReportSchema, recordSeen } from "./health.ts";
import { nearMiss } from "./lookalike.ts";
import { LookalikeReportSchema, ShelfRequestSchema, type ShelfReply } from "./messages.ts";
import {
  STORE_KEY,
  StoreError,
  addButton,
  addRoute,
  parseStore,
  removeButton,
  removeRoute,
  renameButton,
  repickButton,
  repickStep,
  setAdapt,
  setHelperEmail,
  markFine,
  recordLookalike,
  type Store,
} from "./store.ts";

/** The part of chrome.storage.local the writer needs (a fake in unit tests). */
export interface StorageArea {
  get(key: string): Promise<Record<string, unknown>>;
  set(items: Record<string, unknown>): Promise<void>;
}

/**
 * Who sent a message. Only Anchor's own pages (the side panel) may write. Content scripts share
 * the extension id but report the web page's URL, so they are refused.
 */
export interface Sender {
  id?: string;
  url?: string;
  /** Set for content scripts: the tab whose page sent it. */
  tab?: { url?: string };
}

/**
 * The single writer for the shelf. Requests are applied one at a time (each read-modify-write
 * finishes before the next starts), so two quick saves can't overwrite each other.
 *
 * Content scripts may send two kinds of report only, each about their own tab: a page check
 * (`anchor:seen`) and a look-alike warning (`anchor:lookalike-seen`). Page check: about the
 * site of their own tab. It can update health and add variants to that site's fingerprints;
 * nothing else.
 */
export function createWriter(
  area: StorageArea,
  extensionId: string,
  extensionOrigin: string,
  now: () => string = () => new Date().toISOString(),
) {
  let queue: Promise<unknown> = Promise.resolve();

  async function apply(change: (s: Store) => Store): Promise<ShelfReply> {
    const parsed = parseStore((await area.get(STORE_KEY))[STORE_KEY]);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    let next: Store;
    try {
      next = change(parsed.store);
    } catch (e) {
      if (e instanceof StoreError) return { ok: false, error: e.message };
      return { ok: false, error: "invalid data" };
    }
    await area.set({ [STORE_KEY]: next });
    return { ok: true };
  }

  function queued(run: () => Promise<ShelfReply>): Promise<ShelfReply> {
    const result = queue.then(run, run);
    queue = result;
    return result;
  }

  function seen(message: unknown, sender: Sender): Promise<ShelfReply> {
    const page = sender.tab?.url;
    if (sender.id !== extensionId || !page || page.startsWith(extensionOrigin)) {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    const report = SeenReportSchema.safeParse(message);
    if (!report.success) return Promise.resolve({ ok: false, error: "invalid request" });
    let site: string;
    try {
      site = registrableDomain(page);
    } catch {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    if (report.data.site !== site) return Promise.resolve({ ok: false, error: "not allowed" });
    return queued(() => apply((s) => recordSeen(s, report.data, now())));
  }

  /**
   * A look-alike warning (M6), for the helper page. The domain must be the sender's own tab's,
   * and the writer decides itself whether it is a near miss of the person's sites: a content
   * script can't put an arbitrary domain on the helper page.
   */
  function lookalike(message: unknown, sender: Sender): Promise<ShelfReply> {
    const page = sender.tab?.url;
    if (sender.id !== extensionId || !page || page.startsWith(extensionOrigin)) {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    const report = LookalikeReportSchema.safeParse(message);
    if (!report.success) return Promise.resolve({ ok: false, error: "invalid request" });
    let host: string;
    try {
      host = new URL(page).hostname;
    } catch {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    if (report.data.domain !== registrableDomain(page)) {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    return queued(() =>
      apply((s) => {
        const sites = [...s.buttons.map((b) => b.site), ...s.routes.map((r) => r.site)];
        const miss = nearMiss(host, sites, s.fineDomains);
        return miss ? recordLookalike(s, report.data.domain, miss, now()) : s;
      }),
    );
  }

  return function handle(message: unknown, sender: Sender): Promise<ShelfReply> {
    const type = (message as { type?: unknown } | null)?.type;
    if (type === "anchor:seen") return seen(message, sender);
    if (type === "anchor:lookalike-seen") return lookalike(message, sender);
    if (sender.id !== extensionId || !sender.url?.startsWith(extensionOrigin)) {
      return Promise.resolve({ ok: false, error: "not allowed" });
    }
    const req = ShelfRequestSchema.safeParse(message);
    if (!req.success) return Promise.resolve({ ok: false, error: "invalid request" });
    const r = req.data;
    const run = () =>
      apply((s) => {
        switch (r.type) {
          case "anchor:shelf-add":
            return addButton(s, r.fingerprint);
          case "anchor:shelf-rename":
            return renameButton(s, r.id, r.name);
          case "anchor:shelf-remove":
            return removeButton(s, r.id);
          case "anchor:shelf-route-add":
            return addRoute(s, r.route);
          case "anchor:shelf-route-remove":
            return removeRoute(s, r.id);
          case "anchor:shelf-adapt-set":
            return setAdapt(s, r.settings);
          case "anchor:shelf-repick":
            return repickButton(s, r.id, r.fingerprint);
          case "anchor:shelf-route-step-repick":
            return repickStep(s, r.routeId, r.index, r.fingerprint);
          case "anchor:shelf-import":
            return importFix(s, r.fix);
          case "anchor:shelf-helper-email":
            return setHelperEmail(s, r.email);
          case "anchor:shelf-lookalike-fine":
            return markFine(s, r.domain);
        }
      });
    return queued(run);
  };
}
