import { readFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { dirname, extname, join, normalize, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test as base, chromium, type BrowserContext, type Worker } from "@playwright/test";

const here = dirname(fileURLToPath(import.meta.url));
export const EXTENSION_DIR = resolve(here, "../.output/chrome-mv3");
const FIXTURES_DIR = resolve(here, "../../../fixtures");

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".json": "application/json",
  ".css": "text/css",
  ".js": "text/javascript",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml",
  ".svg": "image/svg+xml",
};

/** A strict page policy: only the site's own files; no inline `<style>`, `style=""` or scripts. */
export const STRICT_PAGE_CSP =
  "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self'";

/** Tiny static server for fixture pages on localhost (and `*.test`, mapped to it below). */
function serveFixtures(): Promise<{ server: Server; origin: string }> {
  const server = createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
    const file = normalize(join(FIXTURES_DIR, urlPath));
    if (!file.startsWith(FIXTURES_DIR + sep)) {
      res.writeHead(403).end();
      return;
    }
    readFile(file)
      .then((body) => {
        const headers: Record<string, string> = {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        };
        // M7: `?csp=strict` serves the page the way many banks do: no inline styles or scripts.
        if (new URL(req.url ?? "/", "http://x").searchParams.get("csp") === "strict") {
          headers["content-security-policy"] = STRICT_PAGE_CSP;
        }
        res.writeHead(200, headers);
        res.end(body);
      })
      .catch(() => res.writeHead(404).end());
  });
  return new Promise((ok) =>
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address() as AddressInfo;
      ok({ server, origin: `http://localhost:${port}` });
    }),
  );
}

/** A browser with the built extension loaded, on its own fresh profile (a separate "computer"). */
export async function launchBrowser(): Promise<BrowserContext> {
  return chromium.launchPersistentContext("", {
    // Default: Playwright's bundled Chromium. Set ANCHOR_E2E_CHANNEL=msedge to try Edge.
    channel: process.env.ANCHOR_E2E_CHANNEL ?? "chromium",
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
      // M6: look-alike domains. *.test (reserved, never a real site) goes to the fixture
      // server, and stays on plain http (no automatic https upgrade).
      "--host-resolver-rules=MAP *.test 127.0.0.1",
      "--disable-features=HttpsUpgrades,HttpsFirstBalancedModeAutoEnable",
    ],
  });
}

export async function workerOf(context: BrowserContext): Promise<Worker> {
  return context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
}

/** As if setup was answered "No" to everything (tests of the shelf and tasks start here). */
export async function answerSetup(sw: Worker): Promise<void> {
  await sw.evaluate(async () => {
    const c = (
      globalThis as unknown as {
        chrome: { storage: { local: { set(items: object): Promise<void> } } };
      }
    ).chrome;
    await c.storage.local.set({
      anchor: {
        schemaVersion: 3,
        buttons: [],
        routes: [],
        adapt: { text: "normal", targets: false, calm: false },
      },
    });
  });
}

interface Fixtures {
  /**
   * Start as a fresh install, with the setup questions not answered yet. Off by default: tests of
   * the shelf and tasks start as if setup was answered "No" to everything.
   */
  firstRun: boolean;
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  fixtureOrigin: string;
}

export const test = base.extend<Fixtures>({
  firstRun: [false, { option: true }],
  // eslint-disable-next-line no-empty-pattern
  context: async ({}, use) => {
    const context = await launchBrowser();
    await use(context);
    await context.close();
  },
  serviceWorker: async ({ context, firstRun }, use) => {
    const sw = await workerOf(context);
    if (!firstRun) await answerSetup(sw);
    await use(sw);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  // eslint-disable-next-line no-empty-pattern
  fixtureOrigin: async ({}, use) => {
    const { server, origin } = await serveFixtures();
    await use(origin);
    // The browser holds keep-alive sockets open; drop them or close() waits forever.
    server.closeAllConnections();
    await new Promise((ok) => server.close(ok));
  },
});

export const expect = test.expect;
