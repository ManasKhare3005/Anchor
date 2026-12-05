import {
  indexPage,
  match,
  type MatchOptions,
  type PageIndex,
  DEFAULT_THRESHOLDS,
} from "./match.ts";
import type { Fingerprint, MatchResult } from "./types.ts";

/**
 * Redesign vs. different state (CLAUDE.md § Matching approach): judge a person's fingerprints on
 * a site as a group, not one by one.
 */

export type SiteState = "normal" | "logged-out" | "local-change" | "redesign" | "unknown";

/**
 * - found: located at "sure" or "fairly"
 * - ambiguous: clearly present but look-alikes prevent a pick (e.g. a timeout popup with its own
 *   "Sign out"). Counts as present for the site state; still never pointed at.
 * - missing: nothing similar enough
 */
export type FeatureStatus = "found" | "ambiguous" | "missing";

export interface FeatureObservation {
  fingerprintId: string;
  status: FeatureStatus;
  /** Found, but its text, kind of control or page region differs from what was remembered. */
  changed: boolean;
  result: MatchResult;
}

export interface SiteObservation {
  state: SiteState;
  /** Identifies one page load; the two-visit rule needs two different ones. */
  visitId: string;
  features: FeatureObservation[];
  loginFormPresent: boolean;
}

/**
 * How similar the best candidate must be for a feature to count as still on the page when judging
 * the site's state. Separate from the "fairly sure" bar: this never points at anything, it only
 * tells a redesign (features still there, changed) from a different state (features gone). Kept
 * at the pre-calibration fairly score so raising the pointing bar doesn't turn redesigns into
 * "unknown" (2026-11-24).
 */
export const PRESENCE_FLOOR = 0.35;

function statusOf(r: MatchResult, opts: MatchOptions): FeatureStatus {
  if (r.element) return "found";
  const t = opts.thresholds ?? DEFAULT_THRESHOLDS;
  return r.score >= Math.min(t.fairly.score, PRESENCE_FLOOR) ? "ambiguous" : "missing";
}

/** Found, but its label, kind of control, tag or page region is not what was remembered. */
function changedFrom(r: MatchResult): boolean {
  const best = r.ranked[0];
  if (!r.element || !best) return false;
  const sim = (name: string) => best.signals.find((s) => s.signal === name)?.similarity ?? 1;
  return ["text", "accessibleName", "role", "tag", "trail"].some((name) => sim(name) < 0.999);
}

function hasLoginForm(root: Document | Element): boolean {
  return root.querySelector("input[type='password' i]") !== null;
}

/**
 * `root` may be a ready index (with the document it came from), so several judgements on one page
 * share one pass over it.
 */
export function classifySite(
  root: Document | Element | { doc: Document | Element; index: PageIndex },
  fps: readonly Fingerprint[],
  visitId: string,
  opts: MatchOptions = {},
): SiteObservation {
  // Not a DOM node: a ready index. (`"index" in root` would also be true for an <option>.)
  const ready = "nodeType" in root ? null : root;
  const index = ready ? ready.index : indexPage(root as Document | Element);
  const scope = ready ? ready.doc : (root as Document | Element);
  const features: FeatureObservation[] = fps.map((fp) => {
    const result = match(index, fp, opts);
    const status = statusOf(result, opts);
    return { fingerprintId: fp.id, status, changed: changedFrom(result), result };
  });
  const loginFormPresent = hasLoginForm(scope);

  const total = features.length;
  const present = features.filter((f) => f.status !== "missing").length;
  const missing = total - present;
  const found = features.filter((f) => f.status === "found");
  const moved = found.filter((f) => f.changed).length;

  let state: SiteState;
  if (total === 0) state = "unknown";
  else if (loginFormPresent && present * 2 < total) state = "logged-out";
  else if (present * 2 < total) state = "unknown";
  else if (found.length && moved * 2 >= found.length) state = "redesign";
  else if (missing > 0) state = "local-change";
  else state = "normal";

  return { state, visitId, features, loginFormPresent };
}

/**
 * Report a redesign to the helper only when two separate visits agree: both say "redesign" and
 * mostly the same features changed or went missing.
 */
export function confirmRedesign(prev: SiteObservation, curr: SiteObservation): boolean {
  if (prev.visitId === curr.visitId) return false;
  if (prev.state !== "redesign" || curr.state !== "redesign") return false;
  const affected = (o: SiteObservation) =>
    new Set(
      o.features.filter((f) => f.status === "missing" || f.changed).map((f) => f.fingerprintId),
    );
  const a = affected(prev);
  const b = affected(curr);
  if (!a.size && !b.size) return true;
  let inter = 0;
  for (const id of a) if (b.has(id)) inter++;
  return inter / (a.size + b.size - inter) >= 0.5;
}
