import { registrableDomain } from "@anchor/matcher";

/**
 * The look-alike check (M6). Is this address a near miss of a site the person really uses?
 * Pure: names in, a verdict out. No network, no AI (Hard Rules 6 and 10).
 *
 * Kinds, strongest first:
 * - "letters": look-alike characters from another alphabet (rіverbank with a Cyrillic і).
 *   Almost never innocent, so it warns even if the page doesn't resemble the site.
 * - "ending": the same name with another ending (riverbank.co for riverbank.com).
 * - "spelling": one or two letters off (rlverbank, riverbnak, rivenbank), or ASCII look-alikes
 *   (rn for m, 0 for o).
 * - "brand": the site's name inside another address (riverbank-login.test,
 *   riverbank.secure-pay.test, myriverbank.test).
 * All but "letters" warn only when the page also resembles the site (see content/lookalike.ts).
 */

export type NearMissKind = "letters" | "ending" | "spelling" | "brand";

export interface NearMiss {
  /** The site the person uses that this address resembles. */
  like: string;
  kind: NearMissKind;
}

// --- Punycode (RFC 3492), decoding only -------------------------------------------------------

const BASE = 36;
const TMIN = 1;
const TMAX = 26;

function adaptBias(delta: number, points: number, first: boolean): number {
  let d = first ? Math.floor(delta / 700) : delta >> 1;
  d += Math.floor(d / points);
  let k = 0;
  while (d > ((BASE - TMIN) * TMAX) >> 1) {
    d = Math.floor(d / (BASE - TMIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - TMIN + 1) * d) / (d + 38));
}

function digitOf(c: number): number {
  if (c >= 48 && c <= 57) return c - 22;
  if (c >= 65 && c <= 90) return c - 65;
  if (c >= 97 && c <= 122) return c - 97;
  return BASE;
}

/** One label from its ASCII ("xn--…") form to Unicode. Bad input comes back unchanged. */
export function decodeLabel(label: string): string {
  if (!label.toLowerCase().startsWith("xn--")) return label;
  const input = label.slice(4);
  const b = input.lastIndexOf("-");
  const out: number[] = [];
  for (let j = 0; j < Math.max(b, 0); j++) {
    const c = input.charCodeAt(j);
    if (c >= 0x80) return label;
    out.push(c);
  }
  let n = 128;
  let i = 0;
  let bias = 72;
  for (let idx = b >= 0 ? b + 1 : 0; idx < input.length;) {
    const oldi = i;
    let w = 1;
    for (let k = BASE; ; k += BASE) {
      if (idx >= input.length) return label;
      const d = digitOf(input.charCodeAt(idx++));
      if (d >= BASE) return label;
      i += d * w;
      const t = k <= bias ? TMIN : k >= bias + TMAX ? TMAX : k - bias;
      if (d < t) break;
      w *= BASE - t;
      if (w > 0x7fffffff) return label;
    }
    const len = out.length + 1;
    bias = adaptBias(i - oldi, len, oldi === 0);
    n += Math.floor(i / len);
    i %= len;
    if (n > 0x10ffff) return label;
    out.splice(i, 0, n);
    i++;
  }
  return out.length ? String.fromCodePoint(...out) : label;
}

export function decodeHost(host: string): string {
  return host.toLowerCase().split(".").map(decodeLabel).join(".");
}

// --- Skeletons: what a name looks like --------------------------------------------------------

/** Letters from other alphabets that look like Latin ones (a hand-picked part of Unicode TR39). */
const LOOKS_LIKE: Record<string, string> = {
  // Cyrillic
  а: "a",
  в: "b",
  г: "r",
  е: "e",
  ё: "e",
  з: "3",
  і: "i",
  ї: "i",
  ј: "j",
  к: "k",
  м: "m",
  н: "h",
  о: "o",
  п: "n",
  р: "p",
  с: "c",
  т: "t",
  у: "y",
  х: "x",
  ь: "b",
  ѕ: "s",
  һ: "h",
  ԁ: "d",
  ԛ: "q",
  ԝ: "w",
  ӏ: "l",
  // Greek
  α: "a",
  β: "b",
  ε: "e",
  ι: "i",
  κ: "k",
  ν: "v",
  ο: "o",
  ρ: "p",
  τ: "t",
  υ: "u",
  χ: "x",
  // Latin variants
  ı: "i",
  ł: "l",
  ɑ: "a",
  ɡ: "g",
  ß: "ss",
  æ: "ae",
  ø: "o",
  // ASCII look-alikes
  "0": "o",
  "1": "l",
};

/** How a name looks, so look-alike names compare equal. */
export function skeleton(name: string): string {
  const plain = name.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
  let out = "";
  for (const ch of plain) out += LOOKS_LIKE[ch] ?? ch;
  return out.replace(/rn/g, "m").replace(/vv/g, "w").replace(/cl/g, "d");
}

/** Optimal string alignment distance (Damerau-Levenshtein with adjacent swaps). */
export function distance(a: string, b: string): number {
  const x = [...a];
  const y = [...b];
  const d: number[][] = Array.from({ length: x.length + 1 }, (_, i) =>
    Array.from({ length: y.length + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0)),
  );
  const at = (i: number, j: number) => d[i]?.[j] ?? Infinity;
  for (let i = 1; i <= x.length; i++) {
    for (let j = 1; j <= y.length; j++) {
      const cost = x[i - 1] === y[j - 1] ? 0 : 1;
      let v = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + cost);
      if (i > 1 && j > 1 && x[i - 1] === y[j - 2] && x[i - 2] === y[j - 1]) {
        v = Math.min(v, at(i - 2, j - 2) + 1);
      }
      const row = d[i];
      if (row) row[j] = v;
    }
  }
  return at(x.length, y.length);
}

// --- Domains ----------------------------------------------------------------------------------

interface Parts {
  /** The registrable domain, ASCII ("xn--…" kept), as stored for sites. */
  domain: string;
  /** Its name part, decoded ("riverbank"). */
  name: string;
  /** Everything after the name ("test", "co.uk"). */
  ending: string;
  /** Every label of the full host, decoded, split at hyphens too. */
  words: string[];
}

function partsOf(host: string): Parts | null {
  const h = host.toLowerCase().replace(/\.$/, "");
  if (!h.includes(".") || /^[\d.]+$/.test(h) || h.includes(":")) return null;
  const domain = registrableDomain(`http://${h}/`);
  if (!domain) return null;
  const dot = domain.indexOf(".");
  const labels = decodeHost(h).split(".");
  return {
    domain,
    name: decodeLabel(domain.slice(0, dot)),
    ending: domain.slice(dot + 1),
    words: labels.slice(0, -1).flatMap((l) => [l, ...l.split("-")]),
  };
}

/** Sites that can be imitated: real domain names (not localhost or bare addresses). */
export function trustedSites(sites: Iterable<string>): string[] {
  return [...new Set(sites)].filter((s) => partsOf(s) !== null).sort();
}

const RANK: Record<NearMissKind, number> = { letters: 0, ending: 1, spelling: 2, brand: 3 };

/** How far a name may be misspelled before it stops being a near miss. */
function allowed(len: number): number {
  return len >= 9 ? 2 : len >= 5 ? 1 : 0;
}

function kindFor(here: Parts, site: Parts): NearMissKind | null {
  if (here.domain === site.domain) return null;
  const a = here.name;
  const b = site.name;
  if (a === b) return "ending";
  // Non-ASCII letters that look like the site's name.
  // eslint-disable-next-line no-control-regex
  if (/[^\x00-\x7f]/.test(a) && skeleton(a) === skeleton(b)) return "letters";
  if (skeleton(a) === skeleton(b)) return "spelling";
  const limit = allowed([...b].length);
  if (limit > 0 && Math.min(distance(a, b), distance(skeleton(a), skeleton(b))) <= limit) {
    return "spelling";
  }
  if ([...b].length >= 5) {
    const sb = skeleton(b);
    if (here.words.some((w) => w.includes(b) || skeleton(w).includes(sb))) return "brand";
  }
  return null;
}

/**
 * Is `host` a near miss of one of the person's sites? Null when it is one of them, a domain the
 * helper marked as fine, or not like any of them.
 */
export function nearMiss(
  host: string,
  sites: readonly string[],
  fine: readonly string[] = [],
): NearMiss | null {
  const here = partsOf(host);
  if (!here) return null;
  const trusted = trustedSites(sites);
  if (trusted.includes(here.domain) || fine.includes(here.domain)) return null;
  let best: NearMiss | null = null;
  for (const like of trusted) {
    const site = partsOf(like);
    if (!site) continue;
    const kind = kindFor(here, site);
    if (kind && (!best || RANK[kind] < RANK[best.kind])) best = { like, kind };
  }
  return best;
}

/** The site's name as it appears in text ("riverbank"), for the page-title resemblance check. */
export function brandOf(site: string): string {
  return partsOf(site)?.name ?? "";
}
