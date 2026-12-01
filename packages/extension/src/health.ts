import {
  SignalsSchema,
  confirmRedesign,
  type Fingerprint,
  type SiteObservation,
  type Signals,
} from "@anchor/matcher";
import { z } from "zod";
import type { Route } from "./route.ts";
import type { Store } from "./store.ts";

/**
 * Site health for the helper page (M5): what changed on each site, what couldn't be found, and
 * which tasks broke, with the matcher's reasons. Never page content: only states, scores, the
 * matcher's fixed reason sentences and the labels Anchor already stores.
 *
 * Also the fingerprint self-update (CLAUDE.md § Matching approach): when two separate visits
 * agree the site was redesigned, buttons and steps found for sure in a new form get that form
 * added as a variant.
 */

const StateSchema = z.enum(["normal", "logged-out", "local-change", "redesign", "unknown"]);

const ReasonsSchema = z.array(z.string().max(300)).max(10);

/** One visit's observation, in the compact form the two-visit rule needs. */
const ObservationSchema = z.object({
  visitId: z.string().max(100),
  state: StateSchema,
  features: z
    .array(
      z.object({
        fingerprintId: z.string(),
        status: z.enum(["found", "ambiguous", "missing"]),
        changed: z.boolean(),
      }),
    )
    .max(200),
});

export type Observation = z.infer<typeof ObservationSchema>;

export const ItemHealthSchema = z.object({
  /** found: where it was; changed: found, looks different; lost: not found for sure enough. */
  status: z.enum(["found", "changed", "lost"]),
  tier: z.enum(["sure", "fairly", "unsure"]),
  score: z.number(),
  gap: z.number(),
  reasons: ReasonsSchema,
  at: z.string(),
});

export type ItemHealth = z.infer<typeof ItemHealthSchema>;

export const SiteHealthSchema = z.object({
  state: StateSchema,
  checkedAt: z.string(),
  /** The previous visit, for the two-visit rule. */
  pending: ObservationSchema.nullable(),
  /** When two visits confirmed a redesign. */
  redesignAt: z.string().nullable(),
  items: z.record(z.string(), ItemHealthSchema),
});

export type SiteHealth = z.infer<typeof SiteHealthSchema>;

export const HealthSchema = z.record(z.string(), SiteHealthSchema);

/** A page check from the content script (`anchor:seen`). Validated by the writer. */
export const SeenReportSchema = z.object({
  type: z.literal("anchor:seen"),
  site: z.string().min(1),
  visitId: z.string().min(1).max(100),
  state: StateSchema,
  items: z
    .array(
      z.object({
        id: z.string().min(1),
        status: z.enum(["found", "ambiguous", "missing"]),
        changed: z.boolean(),
        tier: z.enum(["sure", "fairly", "unsure"]),
        score: z.number(),
        gap: z.number(),
        reasons: ReasonsSchema,
        /** The new form, sent only for sure-and-changed items, with no neighbor text. */
        signals: SignalsSchema.optional(),
      }),
    )
    .max(200),
});

export type SeenReport = z.infer<typeof SeenReportSchema>;

export const MAX_VARIANTS = 3;
const MAX_SITES = 200;

/** A form with no neighbor text: echoed values must never be stored (Hard Rule 7). */
export function withoutNeighbors(s: Signals): Signals {
  return { ...s, neighborText: { before: "", after: "" } };
}

function sameSignals(a: Signals, b: Signals): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

/** Add a variant: skipped when already known, oldest dropped beyond MAX_VARIANTS. */
export function withVariant(fp: Fingerprint, signals: Signals, now: string): Fingerprint {
  const form = withoutNeighbors(signals);
  if (sameSignals(withoutNeighbors(fp.signals), form)) return fp;
  if (fp.variants.some((v) => sameSignals(withoutNeighbors(v), form))) return fp;
  return { ...fp, variants: [...fp.variants, form].slice(-MAX_VARIANTS), lastSeenAt: now };
}

/** Every fingerprint id of a site: shelf buttons and task steps. */
export function siteFingerprintIds(store: Store, site: string): Set<string> {
  const ids = new Set<string>();
  for (const b of store.buttons) if (b.site === site) ids.add(b.id);
  for (const r of store.routes) {
    if (r.site !== site) continue;
    for (const s of r.steps) if (s.fingerprint) ids.add(s.fingerprint.id);
  }
  return ids;
}

function asSiteObservation(o: Observation): SiteObservation {
  // confirmRedesign reads only visitId, state and each feature's id, status and changed.
  return {
    state: o.state,
    visitId: o.visitId,
    loginFormPresent: false,
    features: o.features.map((f) => ({ ...f, result: undefined as never })),
  };
}

function updateFingerprints(
  store: Store,
  update: (fp: Fingerprint) => Fingerprint,
): Pick<Store, "buttons" | "routes"> {
  return {
    buttons: store.buttons.map(update),
    routes: store.routes.map((r): Route => ({
      ...r,
      steps: r.steps.map((s) => (s.fingerprint ? { ...s, fingerprint: update(s.fingerprint) } : s)),
    })),
  };
}

/**
 * Record one page check. Items that aren't this site's are ignored. A redesign needs two visits
 * that agree (CLAUDE.md § Matching approach); then sure-and-changed items get their new form as
 * a variant.
 */
export function recordSeen(store: Store, report: SeenReport, now: string): Store {
  const ids = siteFingerprintIds(store, report.site);
  const items = report.items.filter((i) => ids.has(i.id));
  if (!items.length) return store;
  const before = store.health[report.site];
  const obs: Observation = {
    visitId: report.visitId,
    state: report.state,
    features: items.map((i) => ({ fingerprintId: i.id, status: i.status, changed: i.changed })),
  };
  const confirmed =
    before?.pending != null &&
    confirmRedesign(asSiteObservation(before.pending), asSiteObservation(obs));

  const itemHealth: Record<string, ItemHealth> = { ...(before?.items ?? {}) };
  for (const i of items) {
    itemHealth[i.id] = {
      status: i.status === "found" ? (i.changed ? "changed" : "found") : "lost",
      tier: i.tier,
      score: i.score,
      gap: i.gap,
      reasons: i.reasons,
      at: now,
    };
  }
  let health: Record<string, SiteHealth> = {
    ...store.health,
    [report.site]: {
      state: report.state,
      checkedAt: now,
      pending: obs,
      redesignAt: confirmed ? now : (before?.redesignAt ?? null),
      items: itemHealth,
    },
  };
  // Keep the most recently checked sites.
  const entries = Object.entries(health);
  if (entries.length > MAX_SITES) {
    entries.sort(([, a], [, b]) => b.checkedAt.localeCompare(a.checkedAt));
    health = Object.fromEntries(entries.slice(0, MAX_SITES));
  }

  let next: Store = { ...store, health };
  if (confirmed) {
    const forms = new Map<string, Signals>();
    for (const i of items) {
      if (i.tier === "sure" && i.status === "found" && i.changed && i.signals) {
        forms.set(i.id, i.signals);
      }
    }
    if (forms.size) {
      next = {
        ...next,
        ...updateFingerprints(next, (fp) => {
          const s = forms.get(fp.id);
          return s && fp.site === report.site ? withVariant(fp, s, now) : fp;
        }),
      };
    }
  }
  return next;
}

/** Forget an item's health (after a re-pick). */
export function clearItem(store: Store, site: string, id: string): Store {
  const h = store.health[site];
  if (!h || !(id in h.items)) return store;
  const items = Object.fromEntries(Object.entries(h.items).filter(([k]) => k !== id));
  return { ...store, health: { ...store.health, [site]: { ...h, items } } };
}

/** Tasks with at least one lost step on the site, for the helper page. */
export function brokenSteps(store: Store, site: string): { route: Route; steps: number[] }[] {
  const h = store.health[site];
  if (!h) return [];
  return store.routes
    .filter((r) => r.site === site)
    .map((route) => ({
      route,
      steps: route.steps.flatMap((s, i) =>
        s.fingerprint && h.items[s.fingerprint.id]?.status === "lost" ? [i] : [],
      ),
    }))
    .filter((x) => x.steps.length > 0);
}
