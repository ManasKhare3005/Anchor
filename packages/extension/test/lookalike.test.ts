import type { Fingerprint } from "@anchor/matcher";
import { describe, expect, it } from "vitest";
import {
  brandOf,
  decodeHost,
  decodeLabel,
  distance,
  nearMiss,
  skeleton,
  trustedSites,
} from "../src/lookalike.ts";
import {
  MAX_LOOKALIKES,
  STORE_KEY,
  emptyStore,
  markFine,
  recordLookalike,
  type Store,
} from "../src/store.ts";
import { createWriter } from "../src/writer.ts";

const MINE = ["riverbank.test", "brightline.test", "carewell.co.uk", "localhost"];

/** The ASCII form of a Unicode host, as the browser's address shows it. */
function ascii(host: string): string {
  return new URL(`http://${host}/`).hostname;
}

describe("punycode", () => {
  it("decodes what the URL parser encodes", () => {
    for (const h of [
      "rіverbank.test",
      "bücher.example",
      "ρaypal.test",
      "例え.テスト",
      "brіghtlіne.test",
    ]) {
      const a = ascii(h);
      expect(a).toMatch(/xn--/);
      expect(decodeHost(a)).toBe(h.normalize("NFC").toLowerCase());
    }
  });
  it("leaves plain and broken labels alone", () => {
    expect(decodeLabel("riverbank")).toBe("riverbank");
    expect(decodeLabel("xn--")).toBe("xn--");
    expect(decodeLabel("xn--!!!")).toBe("xn--!!!");
    expect(decodeLabel("xn--zzzzzzzzzzzzzzzzzz")).toBe("xn--zzzzzzzzzzzzzzzzzz");
  });
});

describe("skeleton and distance", () => {
  it("look-alike letters compare equal", () => {
    expect(skeleton("rіverbank")).toBe(skeleton("riverbank")); // Cyrillic і
    expect(skeleton("rіvеrbаnk")).toBe(skeleton("riverbank")); // і, е, а
    expect(skeleton("modern")).toBe(skeleton("modem"));
    expect(skeleton("g00gle")).toBe(skeleton("google"));
    expect(skeleton("rivérbank")).toBe(skeleton("riverbank"));
  });
  it("counts edits, with a swap as one", () => {
    expect(distance("riverbank", "riverbank")).toBe(0);
    expect(distance("riverbank", "rlverbank")).toBe(1);
    expect(distance("riverbank", "rievrbank")).toBe(1);
    expect(distance("riverbank", "riverbnk")).toBe(1);
    expect(distance("riverbank", "rivrbnk")).toBe(2);
    expect(distance("", "abc")).toBe(3);
  });
});

describe("near misses of the person's sites", () => {
  const warn: [string, string, string][] = [
    ["rlverbank.test", "riverbank.test", "spelling"],
    ["riverbnak.test", "riverbank.test", "spelling"],
    ["rivrbnk.test", "riverbank.test", "spelling"],
    ["rlverbank.test", "riverbank.test", "spelling"],
    ["brightllne.test", "brightline.test", "spelling"],
    ["rivenbank.test", "riverbank.test", "spelling"],
    ["www.rlverbank.test", "riverbank.test", "spelling"],
    [ascii("rіverbank.test"), "riverbank.test", "letters"],
    [ascii("rіvеrbаnk.example"), "riverbank.test", "letters"],
    [ascii("brіghtlіne.test"), "brightline.test", "letters"],
    ["riverbank.example", "riverbank.test", "ending"],
    ["carewell.com", "carewell.co.uk", "ending"],
    ["riverbank-login.test", "riverbank.test", "brand"],
    ["secure.riverbank.verify-pay.test", "riverbank.test", "brand"],
    ["myriverbankonline.test", "riverbank.test", "brand"],
    ["riverbank.secure-pay.test", "riverbank.test", "brand"],
  ];
  for (const [host, like, kind] of warn) {
    it(`${host} looks like ${like} (${kind})`, () => {
      expect(nearMiss(host, MINE)).toEqual({ like, kind });
    });
  }

  const quiet = [
    "riverbank.test", // the real one
    "www.riverbank.test",
    "online.brightline.test",
    "carewell.co.uk",
    "example.test", // nothing alike
    "riverside.test", // too far
    "bank.test",
    "localhost",
    "127.0.0.1",
    "news.example",
    "rivers.test",
  ];
  for (const host of quiet) {
    it(`${host} is not a near miss`, () => expect(nearMiss(host, MINE)).toBeNull());
  }

  it("short names need an exact look-alike, not a near spelling", () => {
    expect(nearMiss("abcx.test", ["abcd.test"])).toBeNull();
    expect(nearMiss("ab0d.test", ["abod.test"])).toEqual({ like: "abod.test", kind: "spelling" });
    // A short name inside another address isn't treated as brand words.
    expect(nearMiss("bank-login.test", ["bank.test"])).toBeNull();
    expect(nearMiss("bank.example", ["bank.test"])).toEqual({ like: "bank.test", kind: "ending" });
  });

  it("two of the person's own sites never warn about each other", () => {
    expect(nearMiss("riverbank.test", ["riverbank.test", "rlverbank.test"])).toBeNull();
    expect(nearMiss("rlverbank.test", ["riverbank.test", "rlverbank.test"])).toBeNull();
  });

  it("a domain the helper marked as fine never warns", () => {
    expect(nearMiss("riverbank.example", MINE, ["riverbank.example"])).toBeNull();
    expect(nearMiss("riverbank-login.test", MINE, ["riverbank-login.test"])).toBeNull();
  });

  it("the strongest kind wins", () => {
    expect(nearMiss(ascii("rіverbank.example"), MINE)?.kind).toBe("letters");
  });

  it("only real domain names can be imitated", () => {
    expect(trustedSites(["localhost", "127.0.0.1", "riverbank.test", "riverbank.test"])).toEqual([
      "riverbank.test",
    ]);
    expect(brandOf("carewell.co.uk")).toBe("carewell");
    expect(brandOf("localhost")).toBe("");
  });
});

// --- Storage and the writer ---------------------------------------------------------------------

function fp(id: string, site: string): Fingerprint {
  return {
    schemaVersion: 1,
    id,
    site,
    pagePattern: "/home",
    signals: {
      text: "Pay a bill",
      accessibleName: "Pay a bill",
      role: "button",
      tag: "button",
      attributes: {},
      neighborText: { before: "", after: "" },
      ancestorTrail: [],
    },
    variants: [],
    createdAt: "2026-12-01T00:00:00.000Z",
    lastSeenAt: "2026-12-01T00:00:00.000Z",
  };
}

const ORIGIN = "chrome-extension://ext/";
const PANEL = { id: "ext", url: `${ORIGIN}helper.html` };
const tab = (url: string) => ({ id: "ext", url, tab: { url } });

function area(initial: Store) {
  const data: Record<string, unknown> = { [STORE_KEY]: initial };
  return {
    data,
    get: (key: string) => Promise.resolve({ [key]: structuredClone(data[key]) }),
    set: (items: Record<string, unknown>) => {
      Object.assign(data, structuredClone(items));
      return Promise.resolve();
    },
    store: () => data[STORE_KEY] as Store,
  };
}

describe("look-alikes for the helper page", () => {
  const base = (): Store => ({ ...emptyStore(), buttons: [fp("a", "riverbank.test")] });

  it("records domain, site, kind and counts; capped, most recent kept", () => {
    let s = recordLookalike(
      base(),
      "rlverbank.test",
      { like: "riverbank.test", kind: "spelling" },
      "2026-12-02T00:00:00Z",
    );
    s = recordLookalike(
      s,
      "rlverbank.test",
      { like: "riverbank.test", kind: "spelling" },
      "2026-12-03T00:00:00Z",
    );
    expect(s.lookalikes["rlverbank.test"]).toEqual({
      like: "riverbank.test",
      kind: "spelling",
      firstSeen: "2026-12-02T00:00:00Z",
      lastSeen: "2026-12-03T00:00:00Z",
      count: 2,
    });
    for (let i = 0; i < MAX_LOOKALIKES + 5; i++) {
      s = recordLookalike(
        s,
        `riverbank-${i}.test`,
        { like: "riverbank.test", kind: "brand" },
        `2026-12-04T00:00:${String(i).padStart(2, "0")}Z`,
      );
    }
    expect(Object.keys(s.lookalikes)).toHaveLength(MAX_LOOKALIKES);
    expect(s.lookalikes["rlverbank.test"]).toBeUndefined();
    expect(s.lookalikes[`riverbank-${MAX_LOOKALIKES + 4}.test`]).toBeDefined();
    expect(() =>
      recordLookalike(s, "http://bad/", { like: "riverbank.test", kind: "brand" }, "x"),
    ).toThrow();
  });

  it("marking a domain fine removes it and stops recording it", () => {
    let s = recordLookalike(
      base(),
      "rlverbank.test",
      { like: "riverbank.test", kind: "spelling" },
      "t",
    );
    s = markFine(s, "rlverbank.test");
    expect(s.lookalikes).toEqual({});
    expect(s.fineDomains).toEqual(["rlverbank.test"]);
    expect(markFine(s, "rlverbank.test").fineDomains).toEqual(["rlverbank.test"]);
    expect(
      recordLookalike(s, "rlverbank.test", { like: "riverbank.test", kind: "spelling" }, "t"),
    ).toBe(s);
  });

  it("the writer takes a report only about the sender's own tab, and judges it itself", async () => {
    const a = area(base());
    const write = createWriter(a, "ext", ORIGIN, () => "2026-12-03T00:00:00.000Z");
    const report = (domain: string) => ({ type: "anchor:lookalike-seen", domain });

    // Another tab's domain: refused.
    expect((await write(report("rlverbank.test"), tab("http://news.test/"))).ok).toBe(false);
    // Not a near miss of anything the person uses: accepted, nothing stored.
    expect((await write(report("news.test"), tab("http://news.test/"))).ok).toBe(true);
    expect(a.store().lookalikes).toEqual({});
    // From the extension's own pages or another extension: refused.
    expect((await write(report("rlverbank.test"), PANEL)).ok).toBe(false);
    expect(
      (await write(report("rlverbank.test"), { ...tab("http://rlverbank.test/"), id: "evil" })).ok,
    ).toBe(false);
    // A real near miss from its own tab: stored with the writer's own verdict.
    expect((await write(report("rlverbank.test"), tab("http://www.rlverbank.test/login"))).ok).toBe(
      true,
    );
    expect(a.store().lookalikes["rlverbank.test"]).toMatchObject({
      like: "riverbank.test",
      kind: "spelling",
      count: 1,
    });
    // A content script can't mark anything fine.
    expect(
      (
        await write(
          { type: "anchor:shelf-lookalike-fine", domain: "rlverbank.test" },
          tab("http://rlverbank.test/"),
        )
      ).ok,
    ).toBe(false);
    // The helper page can.
    expect(
      (await write({ type: "anchor:shelf-lookalike-fine", domain: "rlverbank.test" }, PANEL)).ok,
    ).toBe(true);
    expect(a.store().fineDomains).toEqual(["rlverbank.test"]);
    expect((await write(report("rlverbank.test"), tab("http://rlverbank.test/"))).ok).toBe(true);
    expect(a.store().lookalikes).toEqual({});
  });
});
