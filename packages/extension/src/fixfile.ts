import { FingerprintSchema } from "@anchor/matcher";
import { z } from "zod";
import { RouteSchema } from "./route.ts";
import type { Store } from "./store.ts";

/**
 * The fix file (M5): the person's buttons and tasks as validated JSON, so a helper can repair a
 * step on their own computer and send it back. Only what Anchor already stores: no health, no
 * setup answers, nothing typed (Hard Rule 7). Moving it is the person's own choice (Hard Rule 6).
 */

export const MAX_FIX_BYTES = 1_000_000;

export const FixFileSchema = z.object({
  anchorFix: z.literal(1),
  exportedAt: z.string(),
  buttons: z.array(FingerprintSchema).max(500),
  routes: z.array(RouteSchema).max(200),
});

export type FixFile = z.infer<typeof FixFileSchema>;

export function exportFix(store: Store, now: string): FixFile {
  return { anchorFix: 1, exportedAt: now, buttons: store.buttons, routes: store.routes };
}

export type FixParse = { ok: true; fix: FixFile } | { ok: false; error: string };

/** Read a fix file's text. Anything too big, not JSON or not a fix file is refused. */
export function parseFix(text: string): FixParse {
  if (text.length > MAX_FIX_BYTES) return { ok: false, error: "too big" };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: "not a fix file" };
  }
  const r = FixFileSchema.safeParse(raw);
  if (!r.success) return { ok: false, error: "not a fix file" };
  const ids = new Set<string>();
  for (const b of r.data.buttons) {
    if (ids.has(b.id)) return { ok: false, error: "not a fix file" };
    ids.add(b.id);
  }
  const routeIds = new Set<string>();
  for (const route of r.data.routes) {
    if (routeIds.has(route.id)) return { ok: false, error: "not a fix file" };
    routeIds.add(route.id);
  }
  return { ok: true, fix: r.data };
}

export interface ImportPlan {
  buttonsAdded: number;
  buttonsUpdated: number;
  tasksAdded: number;
  tasksUpdated: number;
}

export function planImport(store: Store, fix: FixFile): ImportPlan {
  const b = new Set(store.buttons.map((x) => x.id));
  const r = new Set(store.routes.map((x) => x.id));
  return {
    buttonsAdded: fix.buttons.filter((x) => !b.has(x.id)).length,
    buttonsUpdated: fix.buttons.filter((x) => b.has(x.id)).length,
    tasksAdded: fix.routes.filter((x) => !r.has(x.id)).length,
    tasksUpdated: fix.routes.filter((x) => r.has(x.id)).length,
  };
}

/** Merge by id: same id replaced in place (shelf order kept), new ones added at the end. */
export function importFix(store: Store, fix: FixFile): Store {
  const merge = <T extends { id: string }>(have: T[], incoming: T[]): T[] => {
    const byId = new Map(incoming.map((x) => [x.id, x]));
    const out = have.map((x) => byId.get(x.id) ?? x);
    const known = new Set(have.map((x) => x.id));
    return [...out, ...incoming.filter((x) => !known.has(x.id))];
  };
  // What the helper fixed starts with a clean bill of health.
  const fixed = new Set([
    ...fix.buttons.map((b) => b.id),
    ...fix.routes.flatMap((r) => r.steps.flatMap((s) => s.fingerprint?.id ?? [])),
  ]);
  const health = Object.fromEntries(
    Object.entries(store.health).map(([site, h]) => [
      site,
      { ...h, items: Object.fromEntries(Object.entries(h.items).filter(([id]) => !fixed.has(id))) },
    ]),
  );
  return {
    ...store,
    buttons: merge(store.buttons, fix.buttons),
    routes: merge(store.routes, fix.routes),
    health,
  };
}
