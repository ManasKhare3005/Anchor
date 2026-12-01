import type { Fingerprint, Signals } from "@anchor/matcher";
import { describe, expect, it } from "vitest";
import { exportFix, importFix, parseFix, planImport } from "../src/fixfile.ts";
import {
  MAX_VARIANTS,
  brokenSteps,
  recordSeen,
  withVariant,
  type SeenReport,
} from "../src/health.ts";
import { clickStep, withoutNeighborText, yourTurnStep, type Route } from "../src/route.ts";
import {
  STORE_KEY,
  addButton,
  addRoute,
  emptyStore,
  parseStore,
  repickButton,
  repickStep,
  setHelperEmail,
  type Store,
} from "../src/store.ts";
import { createWriter, type StorageArea } from "../src/writer.ts";

const SITE = "riverbank.test";

function signals(text: string, neighbor = ""): Signals {
  return {
    text,
    accessibleName: text,
    role: "button",
    tag: "button",
    attributes: {},
    neighborText: { before: neighbor, after: "" },
    ancestorTrail: [],
  };
}

function fp(id: string, text = "Pay a bill", site = SITE, neighbor = "Your accounts"): Fingerprint {
  return {
    schemaVersion: 1,
    id,
    site,
    pagePattern: "/home",
    signals: signals(text, neighbor),
    variants: [],
    createdAt: "2026-11-01T00:00:00.000Z",
    lastSeenAt: "2026-11-01T00:00:00.000Z",
  };
}

function storeWith(...buttons: Fingerprint[]): Store {
  return buttons.reduce((s, b) => addButton(s, b), emptyStore());
}

type Item = SeenReport["items"][number];

function item(id: string, over: Partial<Item> = {}): Item {
  return {
    id,
    status: "found",
    changed: false,
    tier: "sure",
    score: 0.9,
    gap: 0.5,
    reasons: ["Best candidate scored 90%; next best is 50% lower."],
    ...over,
  };
}

function report(visitId: string, state: SeenReport["state"], items: Item[]): SeenReport {
  return { type: "anchor:seen", site: SITE, visitId, state, items };
}

describe("site health and the two-visit rule", () => {
  it("records what was found, changed and lost, with the matcher's reasons", () => {
    const s = recordSeen(
      storeWith(fp("a"), fp("b"), fp("c")),
      report("v1", "local-change", [
        item("a"),
        item("b", { changed: true }),
        item("c", {
          status: "missing",
          tier: "unsure",
          reasons: ["No element is similar enough."],
        }),
      ]),
      "2026-12-01T00:00:00.000Z",
    );
    const h = s.health[SITE];
    expect(h?.state).toBe("local-change");
    expect(h?.items.a?.status).toBe("found");
    expect(h?.items.b?.status).toBe("changed");
    expect(h?.items.c?.status).toBe("lost");
    expect(h?.items.c?.reasons).toEqual(["No element is similar enough."]);
    expect(h?.redesignAt).toBeNull();
  });

  it("ignores fingerprints that aren't this site's", () => {
    const s = recordSeen(
      storeWith(fp("a"), fp("x", "Pay", "other.test")),
      report("v1", "normal", [item("x"), item("nope")]),
      "2026-12-01T00:00:00.000Z",
    );
    expect(s.health).toEqual({});
  });

  const redesigned = (visit: string) =>
    report(visit, "redesign", [
      item("a", { changed: true, signals: signals("Pay bills", "Balance $2,431.18") }),
      item("b", { changed: true, tier: "fairly", signals: signals("Statements") }),
      item("c", { status: "missing", tier: "unsure" }),
    ]);

  it("one redesigned visit is not enough: no redesign, no fingerprint changes", () => {
    const start = storeWith(fp("a"), fp("b"), fp("c"));
    const s = recordSeen(start, redesigned("v1"), "2026-12-01T00:00:00.000Z");
    expect(s.health[SITE]?.redesignAt).toBeNull();
    expect(s.buttons).toEqual(start.buttons);
  });

  it("the same visit twice is not two visits", () => {
    let s = storeWith(fp("a"), fp("b"), fp("c"));
    s = recordSeen(s, redesigned("v1"), "2026-12-01T00:00:00.000Z");
    s = recordSeen(s, redesigned("v1"), "2026-12-01T00:01:00.000Z");
    expect(s.health[SITE]?.redesignAt).toBeNull();
  });

  it("two visits agree: redesign confirmed; sure-and-changed buttons learn the new form, without neighbor text", () => {
    let s = storeWith(fp("a"), fp("b"), fp("c"));
    s = recordSeen(s, redesigned("v1"), "2026-12-01T00:00:00.000Z");
    s = recordSeen(s, redesigned("v2"), "2026-12-02T00:00:00.000Z");
    expect(s.health[SITE]?.redesignAt).toBe("2026-12-02T00:00:00.000Z");
    const [a, b, c] = s.buttons;
    expect(a?.variants).toEqual([
      { ...signals("Pay bills"), neighborText: { before: "", after: "" } },
    ]);
    expect(JSON.stringify(a)).not.toContain("2,431.18");
    expect(a?.lastSeenAt).toBe("2026-12-02T00:00:00.000Z");
    // Fairly sure is a guess: never learned from. Lost: nothing to learn.
    expect(b?.variants).toEqual([]);
    expect(c?.variants).toEqual([]);
    // The original form stays: the old layout may come back (A/B tests).
    expect(a?.signals.text).toBe("Pay a bill");
  });

  it("task steps learn too", () => {
    const r: Route = { id: "r", name: "Pay", site: SITE, steps: [clickStep(fp("s1"))] };
    let s = addRoute(emptyStore(), r);
    const rep = (v: string) =>
      report(v, "redesign", [item("s1", { changed: true, signals: signals("Pay bills") })]);
    s = recordSeen(s, rep("v1"), "2026-12-01T00:00:00.000Z");
    s = recordSeen(s, rep("v2"), "2026-12-02T00:00:00.000Z");
    expect(s.routes[0]?.steps[0]?.fingerprint?.variants).toHaveLength(1);
  });

  it("variants: no duplicates, at most MAX_VARIANTS, oldest dropped", () => {
    let f = fp("a");
    f = withVariant(f, signals("Pay a bill", "other"), "t"); // same as the original, bar neighbors
    expect(f.variants).toEqual([]);
    for (const t of ["v1", "v2", "v3", "v4", "v2"]) f = withVariant(f, signals(t), "t");
    expect(f.variants.map((v) => v.text)).toEqual(["v2", "v3", "v4"]);
    expect(f.variants).toHaveLength(MAX_VARIANTS);
  });

  it("names the tasks with a lost step", () => {
    const r: Route = {
      id: "r",
      name: "Pay",
      site: SITE,
      steps: [clickStep(fp("s1")), clickStep(fp("s2", "Continue"))],
    };
    let s = addRoute(emptyStore(), r);
    s = recordSeen(
      s,
      report("v1", "local-change", [item("s1"), item("s2", { status: "missing", tier: "unsure" })]),
      "t",
    );
    expect(brokenSteps(s, SITE).map((b) => [b.route.id, b.steps])).toEqual([["r", [1]]]);
  });
});

describe("re-pick", () => {
  it("a button keeps its id, name, date and place; old forms and health go", () => {
    let s = storeWith(fp("a"), { ...fp("b", "Statements"), personalName: "My papers" }, fp("c"));
    s = recordSeen(
      s,
      report("v1", "local-change", [item("b", { status: "missing", tier: "unsure" })]),
      "t",
    );
    const picked = {
      ...fp("new-id", "Documents"),
      personalName: "ignored",
      variants: [signals("x")],
    };
    s = repickButton(s, "b", picked);
    expect(s.buttons.map((b) => b.id)).toEqual(["a", "b", "c"]);
    const b = s.buttons[1];
    expect(b?.personalName).toBe("My papers");
    expect(b?.signals.text).toBe("Documents");
    expect(b?.variants).toEqual([]);
    expect(b?.createdAt).toBe("2026-11-01T00:00:00.000Z");
    expect(s.health[SITE]?.items.b).toBeUndefined();
  });

  it("refuses a button from another website or an unknown id", () => {
    const s = storeWith(fp("a"));
    expect(() => repickButton(s, "a", fp("z", "Pay", "evil.test"))).toThrow();
    expect(() => repickButton(s, "nope", fp("z"))).toThrow();
  });

  it("a click step's words follow the new label; a your-turn step keeps its words", () => {
    const route: Route = {
      id: "r",
      name: "Pay",
      site: SITE,
      steps: [clickStep(fp("s1", "Bill Pay")), yourTurnStep(fp("s2", "Amount"), "type")],
    };
    let s = addRoute(emptyStore(), route);
    s = repickStep(s, "r", 0, fp("n1", "Pay bills"));
    s = repickStep(s, "r", 1, fp("n2", "How much"));
    const [a, b] = s.routes[0]?.steps ?? [];
    expect(a?.instruction).toBe('Click "Pay bills".');
    expect(a?.fingerprint?.id).toBe("s1");
    expect(b?.instruction).toBe('Your turn: fill in "Amount".');
    expect(b?.fingerprint?.signals.text).toBe("How much");
  });

  it("a step recorded without neighbor text stays without it (Hard Rule 7)", () => {
    const route: Route = {
      id: "r",
      name: "Pay",
      site: SITE,
      steps: [clickStep(withoutNeighborText(fp("s1", "Confirm")))],
    };
    let s = addRoute(emptyStore(), route);
    s = repickStep(s, "r", 0, fp("n", "Confirm and pay", SITE, "Account Quokka Lantern 73.19"));
    expect(JSON.stringify(s)).not.toContain("Quokka");
  });
});

describe("fix file", () => {
  const route: Route = { id: "r", name: "Pay", site: SITE, steps: [clickStep(fp("s1"))] };
  const full = addRoute(storeWith(fp("a"), fp("b")), route);

  it("round-trips buttons and tasks, and nothing else", () => {
    const withAnswers = { ...full, adapt: { text: "larger" as const, targets: true, calm: true } };
    const text = JSON.stringify(exportFix(withAnswers, "2026-12-01T00:00:00.000Z"));
    expect(text).not.toContain("larger");
    const parsed = parseFix(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const into = importFix(emptyStore(), parsed.fix);
    expect(into.buttons).toEqual(full.buttons);
    expect(into.routes).toEqual(full.routes);
    expect(into.adapt).toBeNull();
  });

  it("merges by id: replaced in place, new ones at the end", () => {
    const fix = {
      ...exportFix(full, "t"),
      buttons: [fp("c"), { ...fp("a", "Pay bills") }],
      routes: [],
    };
    expect(planImport(full, fix)).toEqual({
      buttonsAdded: 1,
      buttonsUpdated: 1,
      tasksAdded: 0,
      tasksUpdated: 0,
    });
    const s = importFix(full, fix);
    expect(s.buttons.map((b) => [b.id, b.signals.text])).toEqual([
      ["a", "Pay bills"],
      ["b", "Pay a bill"],
      ["c", "Pay a bill"],
    ]);
    expect(s.routes).toEqual(full.routes);
  });

  it("clears health for what was fixed", () => {
    let s = recordSeen(
      full,
      report("v1", "local-change", [item("a", { status: "missing", tier: "unsure" })]),
      "t",
    );
    s = importFix(s, { ...exportFix(full, "t"), buttons: [fp("a", "Pay bills")], routes: [] });
    expect(s.health[SITE]?.items.a).toBeUndefined();
  });

  it("refuses anything that isn't a fix file", () => {
    for (const text of [
      "not json",
      "{}",
      JSON.stringify({ anchorFix: 2, exportedAt: "t", buttons: [], routes: [] }),
      JSON.stringify({ ...exportFix(full, "t"), buttons: [{ id: "a" }] }),
      JSON.stringify({ ...exportFix(full, "t"), buttons: [fp("a"), fp("a")] }),
      "x".repeat(1_000_001),
    ]) {
      expect(parseFix(text).ok).toBe(false);
    }
  });
});

describe("helper email", () => {
  it("accepts an address or nothing", () => {
    expect(setHelperEmail(emptyStore(), " kid@example.com ").helperEmail).toBe("kid@example.com");
    expect(setHelperEmail(emptyStore(), "").helperEmail).toBe("");
    expect(() => setHelperEmail(emptyStore(), "not an email")).toThrow();
  });
});

function fakeArea(initial?: unknown): StorageArea & { data: Record<string, unknown> } {
  const data: Record<string, unknown> = initial === undefined ? {} : { [STORE_KEY]: initial };
  return {
    data,
    get: (key) => Promise.resolve(key in data ? { [key]: structuredClone(data[key]) } : {}),
    set: (items) => {
      Object.assign(data, structuredClone(items));
      return Promise.resolve();
    },
  };
}

const ORIGIN = "chrome-extension://ext/";
const PANEL = { id: "ext", url: `${ORIGIN}helper.html` };
const PAGE = (url: string) => ({ id: "ext", url, tab: { url } });

describe("writer: page checks from content scripts", () => {
  const start = () => fakeArea(storeWith(fp("a")));

  it("accepts a page check about the sending tab's own site", async () => {
    const area = start();
    const write = createWriter(area, "ext", ORIGIN);
    const r = await write(
      report("v1", "normal", [item("a")]),
      PAGE("https://www.riverbank.test/home"),
    );
    expect(r.ok).toBe(true);
    const s = parseStore(area.data[STORE_KEY]);
    expect(s.ok && s.store.health[SITE]?.items.a?.status).toBe("found");
  });

  it("refuses a page check about another site, from a page that isn't a tab, or from another extension", async () => {
    const area = start();
    const before = structuredClone(area.data);
    const write = createWriter(area, "ext", ORIGIN);
    const rep = report("v1", "normal", [item("a")]);
    expect((await write(rep, PAGE("https://evil.test/"))).ok).toBe(false);
    expect((await write(rep, { id: "ext", url: "https://www.riverbank.test/" })).ok).toBe(false);
    expect((await write(rep, { ...PAGE("https://www.riverbank.test/"), id: "other" })).ok).toBe(
      false,
    );
    expect((await write(rep, PANEL)).ok).toBe(false);
    expect(area.data).toEqual(before);
  });

  it("content scripts still can't send anything else", async () => {
    const area = start();
    const write = createWriter(area, "ext", ORIGIN);
    const page = PAGE("https://www.riverbank.test/home");
    for (const msg of [
      { type: "anchor:shelf-remove", id: "a" },
      { type: "anchor:shelf-import", fix: exportFix(emptyStore(), "t") },
      { type: "anchor:shelf-helper-email", email: "x@example.com" },
    ]) {
      expect(await write(msg, page)).toEqual({ ok: false, error: "not allowed" });
    }
  });

  it("panel requests for re-pick, import and helper email go through", async () => {
    const area = start();
    const write = createWriter(area, "ext", ORIGIN);
    expect(
      (await write({ type: "anchor:shelf-repick", id: "a", fingerprint: fp("n", "Bills") }, PANEL))
        .ok,
    ).toBe(true);
    expect(
      (await write({ type: "anchor:shelf-import", fix: exportFix(storeWith(fp("z")), "t") }, PANEL))
        .ok,
    ).toBe(true);
    expect(
      (await write({ type: "anchor:shelf-helper-email", email: "kid@example.com" }, PANEL)).ok,
    ).toBe(true);
    expect((await write({ type: "anchor:shelf-helper-email", email: "nope" }, PANEL)).ok).toBe(
      false,
    );
    const s = parseStore(area.data[STORE_KEY]);
    expect(s.ok && s.store.buttons.map((b) => [b.id, b.signals.text])).toEqual([
      ["a", "Bills"],
      ["z", "Pay a bill"],
    ]);
    expect(s.ok && s.store.helperEmail).toBe("kid@example.com");
  });
});
