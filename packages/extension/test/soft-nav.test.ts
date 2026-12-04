import { JSDOM } from "jsdom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchSoftNavigation } from "../src/content/soft-nav.ts";

function app() {
  const dom = new JSDOM(`<!doctype html><body><main id="view">Home</main></body>`, {
    url: "http://localhost/app/home",
  });
  const win = dom.window as unknown as Window & typeof globalThis;
  const settled: string[] = [];
  const stop = watchSoftNavigation(
    win,
    () => win.location.href,
    (h) => settled.push(h),
    {
      quietMs: 100,
      maxWaitMs: 1000,
      maxChecks: 3,
    },
  );
  const draw = (text: string) => {
    const view = win.document.getElementById("view");
    if (view) view.textContent = text;
  };
  const move = (path: string) => {
    win.history.pushState({}, "", path);
    draw(path);
  };
  return { win, settled, stop, draw, move };
}

/** Let the mutation observer's callbacks run, then move the clock. */
async function tick(ms: number): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  vi.advanceTimersByTime(ms);
}

describe("single-page-app re-check", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fires once, after the new screen is drawn and the page is quiet", async () => {
    const a = app();
    a.move("/app/settings");
    await tick(50);
    a.draw("Settings, still drawing");
    await tick(50);
    expect(a.settled).toEqual([]);
    await tick(150);
    expect(a.settled).toEqual(["http://localhost/app/settings"]);
    await tick(2000);
    expect(a.settled).toHaveLength(1);
    a.stop();
  });

  it("page changes without a new address never fire", async () => {
    const a = app();
    for (let i = 0; i < 5; i++) {
      a.draw(`Home ${i}`);
      await tick(200);
    }
    expect(a.settled).toEqual([]);
    a.stop();
  });

  it("a hash route counts as a new address", async () => {
    const a = app();
    a.win.location.hash = "#/bills";
    a.draw("Bills");
    await tick(200);
    expect(a.settled).toEqual(["http://localhost/app/home#/bills"]);
    a.stop();
  });

  it("a page that never stops changing is still checked, by the longest wait", async () => {
    const a = app();
    a.move("/app/feed");
    for (let i = 0; i < 15; i++) {
      a.draw(`Feed ${i}`);
      await tick(80);
    }
    expect(a.settled).toEqual(["http://localhost/app/feed"]);
    a.stop();
  });

  it("stops after the most re-checks per load, and after stop()", async () => {
    const a = app();
    for (const p of ["/a", "/b", "/c", "/d"]) {
      a.move(p);
      await tick(200);
    }
    expect(a.settled).toHaveLength(3);
    a.stop();
    const b = app();
    b.stop();
    b.move("/x");
    await tick(2000);
    expect(b.settled).toEqual([]);
  });
});
