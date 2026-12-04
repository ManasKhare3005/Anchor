import { FingerprintSchema, type Fingerprint } from "@anchor/matcher";
import { z } from "zod";
import { AdaptSettingsSchema, type AdaptSettings } from "./adapt.ts";
import { HealthSchema, clearItem, withoutNeighbors } from "./health.ts";
import { RouteSchema, clickInstruction, type Route } from "./route.ts";

/**
 * The My buttons shelf, as stored in chrome.storage.local (CLAUDE.md § Technical decisions).
 *
 * Pure functions only. The service worker is the single writer (src/writer.ts); everything else
 * reads. Shelf order is array order, so a site's buttons always appear in the order they were
 * remembered.
 */

export const STORE_KEY = "anchor";
export const STORE_VERSION = 5;

/** A registrable domain in its ASCII form ("xn--…" for other alphabets). */
export const DomainSchema = z
  .string()
  .min(3)
  .max(253)
  .regex(/^[a-z0-9-]+(\.[a-z0-9-]+)+$/);

/** A website that looked like one of the person's sites and was warned about (M6). Domain only. */
export const LookalikeSeenSchema = z.object({
  like: DomainSchema,
  kind: z.enum(["letters", "ending", "spelling", "brand"]),
  firstSeen: z.string().max(40),
  lastSeen: z.string().max(40),
  count: z.number().int().min(1),
});
export type LookalikeSeen = z.infer<typeof LookalikeSeenSchema>;

/** At most this many look-alike websites are kept for the helper (the most recent). */
export const MAX_LOOKALIKES = 50;

export const StoreSchema = z.object({
  schemaVersion: z.literal(STORE_VERSION),
  buttons: z.array(FingerprintSchema),
  routes: z.array(RouteSchema),
  /** The person's setup answers (M4). null: setup not answered yet. */
  adapt: AdaptSettingsSchema.nullable(),
  /** Per site: what changed, what wasn't found (M5, for the helper page). */
  health: HealthSchema,
  /** Where "Email it to my helper" sends the help note. Empty: the person chooses. */
  helperEmail: z.string(),
  /** Websites that looked like the person's sites (M6, for the helper page). */
  lookalikes: z.record(DomainSchema, LookalikeSeenSchema),
  /** Domains the helper marked as fine: no look-alike warning there. */
  fineDomains: z.array(DomainSchema).max(500),
});

/** Version 4 (M5): plus health and the helper's email. Migrated on read. */
const StoreV4Schema = StoreSchema.omit({ lookalikes: true, fineDomains: true }).extend({
  schemaVersion: z.literal(4),
});

/** Version 3 (M4): plus setup answers. Migrated on read; the next write stores version 4. */
const StoreV3Schema = z.object({
  schemaVersion: z.literal(3),
  buttons: z.array(FingerprintSchema),
  routes: z.array(RouteSchema),
  adapt: AdaptSettingsSchema.nullable(),
});

/** Version 2 (M3): buttons and routes. Migrated on read. */
const StoreV2Schema = z.object({
  schemaVersion: z.literal(2),
  buttons: z.array(FingerprintSchema),
  routes: z.array(RouteSchema),
});

/** Version 1 (M2): buttons only. Migrated on read. */
const StoreV1Schema = z.object({
  schemaVersion: z.literal(1),
  buttons: z.array(FingerprintSchema),
});

export type Store = z.infer<typeof StoreSchema>;

export const MAX_NAME_LENGTH = 60;

export function emptyStore(): Store {
  return {
    schemaVersion: STORE_VERSION,
    buttons: [],
    routes: [],
    adapt: null,
    health: {},
    helperEmail: "",
    lookalikes: {},
    fineDomains: [],
  };
}

export type Parsed = { ok: true; store: Store } | { ok: false; error: string };

/**
 * Nothing stored yet is an empty shelf. Anything stored that doesn't validate is reported, never
 * silently replaced: the writer refuses to write over data it can't read.
 */
export function parseStore(raw: unknown): Parsed {
  if (raw === undefined) return { ok: true, store: emptyStore() };
  const r = StoreSchema.safeParse(raw);
  if (r.success) return { ok: true, store: r.data };
  const v4 = StoreV4Schema.safeParse(raw);
  if (v4.success)
    return { ok: true, store: { ...emptyStore(), ...v4.data, schemaVersion: STORE_VERSION } };
  const v3 = StoreV3Schema.safeParse(raw);
  if (v3.success)
    return { ok: true, store: { ...emptyStore(), ...v3.data, schemaVersion: STORE_VERSION } };
  const v2 = StoreV2Schema.safeParse(raw);
  if (v2.success)
    return { ok: true, store: { ...emptyStore(), ...v2.data, schemaVersion: STORE_VERSION } };
  const v1 = StoreV1Schema.safeParse(raw);
  if (v1.success) return { ok: true, store: { ...emptyStore(), buttons: v1.data.buttons } };
  return { ok: false, error: "stored data is invalid" };
}

/** A personal name: single line, trimmed, length-capped. Empty means "no name". */
export function cleanName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME_LENGTH);
}

export function buttonsFor(store: Store, site: string): Fingerprint[] {
  return store.buttons.filter((b) => b.site === site);
}

/** The name shown on the shelf: the person's own name, else the site's label. */
export function displayName(fp: Fingerprint): string {
  return fp.personalName || fp.signals.text || fp.signals.accessibleName || "Button";
}

export class StoreError extends Error {}

export function addButton(store: Store, fp: Fingerprint): Store {
  const parsed = FingerprintSchema.parse(fp);
  if (store.buttons.some((b) => b.id === parsed.id)) {
    throw new StoreError("a button with this id is already on the shelf");
  }
  const name = cleanName(parsed.personalName ?? "");
  const { personalName: _drop, ...rest } = parsed;
  void _drop;
  const button: Fingerprint = name ? { ...rest, personalName: name } : rest;
  return { ...store, buttons: [...store.buttons, button] };
}

export function renameButton(store: Store, id: string, name: string): Store {
  if (!store.buttons.some((b) => b.id === id)) throw new StoreError("no such button");
  const clean = cleanName(name);
  return {
    ...store,
    buttons: store.buttons.map((b) => {
      if (b.id !== id) return b;
      const { personalName: _drop, ...rest } = b;
      void _drop;
      return clean ? { ...rest, personalName: clean } : rest;
    }),
  };
}

export function removeButton(store: Store, id: string): Store {
  if (!store.buttons.some((b) => b.id === id)) throw new StoreError("no such button");
  return { ...store, buttons: store.buttons.filter((b) => b.id !== id) };
}

// ---- Routes ----

export function routesFor(store: Store, site: string): Route[] {
  return store.routes.filter((r) => r.site === site);
}

export function addRoute(store: Store, route: Route): Store {
  const parsed = RouteSchema.parse({ ...route, name: cleanName(route.name) });
  if (store.routes.some((r) => r.id === parsed.id)) {
    throw new StoreError("a task with this id is already saved");
  }
  return { ...store, routes: [...store.routes, parsed] };
}

export function removeRoute(store: Store, id: string): Store {
  if (!store.routes.some((r) => r.id === id)) throw new StoreError("no such task");
  return { ...store, routes: store.routes.filter((r) => r.id !== id) };
}

// ---- Adapt ----

export function setAdapt(store: Store, settings: AdaptSettings): Store {
  return { ...store, adapt: AdaptSettingsSchema.parse(settings) };
}

// ---- Helper tools (M5) ----

/**
 * The helper picked a lost button again: new signals, same id, name, creation date and place on
 * the shelf. Old forms are dropped (they no longer match the site). Its health is cleared.
 */
export function repickButton(store: Store, id: string, picked: Fingerprint): Store {
  const old = store.buttons.find((b) => b.id === id);
  if (!old) throw new StoreError("no such button");
  const fresh = FingerprintSchema.parse(picked);
  if (fresh.site !== old.site) throw new StoreError("a button from another website");
  const { personalName: _drop, ...rest } = fresh;
  void _drop;
  const button: Fingerprint = {
    ...rest,
    id: old.id,
    createdAt: old.createdAt,
    variants: [],
    ...(old.personalName ? { personalName: old.personalName } : {}),
  };
  const next = { ...store, buttons: store.buttons.map((b) => (b.id === id ? button : b)) };
  return clearItem(next, old.site, id);
}

/**
 * The helper picked a lost task step again. Same step id and kind. A click step's words follow
 * the new label; a "your turn" step keeps its words (they name the field). A step recorded
 * without neighbor text stays without it (Hard Rule 7).
 */
export function repickStep(
  store: Store,
  routeId: string,
  index: number,
  picked: Fingerprint,
): Store {
  const route = store.routes.find((r) => r.id === routeId);
  const step = route?.steps[index];
  if (!route || !step?.fingerprint) throw new StoreError("no such step");
  const old = step.fingerprint;
  let fresh = FingerprintSchema.parse(picked);
  if (fresh.site !== route.site) throw new StoreError("a step from another website");
  const hadNeighbors = old.signals.neighborText.before || old.signals.neighborText.after;
  if (!hadNeighbors) fresh = { ...fresh, signals: withoutNeighbors(fresh.signals) };
  const { personalName: _drop, ...rest } = fresh;
  void _drop;
  const fp: Fingerprint = { ...rest, id: old.id, createdAt: old.createdAt, variants: [] };
  const instruction = step.kind === "click" ? clickInstruction(fp) : step.instruction;
  const steps = route.steps.map((s, i) =>
    i === index ? { ...s, fingerprint: fp, instruction } : s,
  );
  const next = {
    ...store,
    routes: store.routes.map((r) => (r.id === routeId ? { ...r, steps } : r)),
  };
  return clearItem(next, route.site, old.id);
}

export const HelperEmailSchema = z.union([z.literal(""), z.email().max(200)]);

export function setHelperEmail(store: Store, email: string): Store {
  return { ...store, helperEmail: HelperEmailSchema.parse(email.trim()) };
}

/** Note a look-alike warning for the helper page: domain, the site it resembled, why, when. */
export function recordLookalike(
  store: Store,
  domain: string,
  seen: Pick<LookalikeSeen, "like" | "kind">,
  now: string,
): Store {
  const d = DomainSchema.parse(domain);
  if (store.fineDomains.includes(d)) return store;
  const before = store.lookalikes[d];
  const entry = LookalikeSeenSchema.parse({
    like: seen.like,
    kind: seen.kind,
    firstSeen: before?.firstSeen ?? now,
    lastSeen: now,
    count: (before?.count ?? 0) + 1,
  });
  const all = Object.entries({ ...store.lookalikes, [d]: entry });
  all.sort(([, a], [, b]) => b.lastSeen.localeCompare(a.lastSeen));
  return { ...store, lookalikes: Object.fromEntries(all.slice(0, MAX_LOOKALIKES)) };
}

/** The helper says this website is fine: no more warnings there. */
export function markFine(store: Store, domain: string): Store {
  const d = DomainSchema.parse(domain);
  const lookalikes = Object.fromEntries(Object.entries(store.lookalikes).filter(([k]) => k !== d));
  const fineDomains = store.fineDomains.includes(d) ? store.fineDomains : [...store.fineDomains, d];
  return { ...store, lookalikes, fineDomains };
}
