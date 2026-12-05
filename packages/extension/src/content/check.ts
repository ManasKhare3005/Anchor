import {
  classifySite,
  indexPage,
  pagePatternOf,
  registrableDomain,
  signalsOf,
  type Fingerprint,
  type SiteObservation,
} from "@anchor/matcher";
import { withoutNeighbors, type SeenReport } from "../health.ts";
import type { Store } from "../store.ts";

/**
 * The page check (M5): after a page loads, judge this site's buttons and task steps that belong
 * on this page and report to the writer, for the helper page and the fingerprint self-update.
 * Reads and reports only: the page is untouched.
 *
 * Which fingerprints belong here: grouped by the page they were recorded on. The group recorded
 * on this page is always judged. A group from another address is judged only when at least half
 * of it is present (the page moved, or a redesign changed its address); otherwise it is
 * another page's group, and its features aren't "lost" here.
 *
 * Never page content: tiers, scores, the matcher's fixed reason sentences, and, for features
 * found for sure in a new form, that form's signals without neighbor text (Hard Rule 7).
 */

function groups(fps: readonly Fingerprint[]): Map<string, Fingerprint[]> {
  const out = new Map<string, Fingerprint[]>();
  const seen = new Set<string>();
  for (const fp of fps) {
    if (seen.has(fp.id)) continue;
    seen.add(fp.id);
    const g = out.get(fp.pagePattern) ?? [];
    g.push(fp);
    out.set(fp.pagePattern, g);
  }
  return out;
}

function present(o: SiteObservation): number {
  return o.features.filter((f) => f.status !== "missing").length;
}

/** The report for this page, or null when nothing of the site's belongs here. */
export function pageReport(doc: Document, store: Store, visitId: string): SeenReport | null {
  const href = doc.location.href;
  let site: string;
  try {
    site = registrableDomain(href);
  } catch {
    return null;
  }
  const here = pagePatternOf(href);
  const fps = [
    ...store.buttons.filter((b) => b.site === site),
    ...store.routes
      .filter((r) => r.site === site)
      .flatMap((r) => r.steps.flatMap((s) => s.fingerprint ?? [])),
  ];
  if (!fps.length || !doc.body) return null;

  // One pass over the page for every judgement below (M7: large pages).
  const page = { doc, index: indexPage(doc) };
  const judged: SiteObservation["features"] = [];
  for (const [pattern, group] of groups(fps)) {
    const obs = classifySite(page, group, visitId);
    if (pattern !== here && present(obs) * 2 < group.length) continue;
    judged.push(...obs.features);
  }
  if (!judged.length) return null;
  // The site's state from everything judged on this page, as one group.
  const state = classifySite(
    page,
    fps.filter((fp) => judged.some((f) => f.fingerprintId === fp.id)),
    visitId,
  ).state;

  return {
    type: "anchor:seen",
    site,
    visitId,
    state,
    items: judged.map((f) => {
      const r = f.result;
      const learn = r.tier === "sure" && f.status === "found" && f.changed && r.element;
      return {
        id: f.fingerprintId,
        status: f.status,
        changed: f.changed,
        tier: r.tier,
        score: r.score,
        gap: r.runnerUpGap,
        reasons: r.reasons.slice(0, 10).map((x) => x.slice(0, 300)),
        ...(learn && r.element ? { signals: withoutNeighbors(signalsOf(r.element)) } : {}),
      };
    }),
  };
}
