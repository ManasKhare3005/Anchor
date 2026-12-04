/**
 * Single-page apps change the address without loading a new page. The page check (M5) runs once
 * per load, so without this a single-page app's other screens would never be checked.
 *
 * Watches for the address changing (history, hash, or a re-render that came with a new address),
 * waits until the page has been quiet for a moment (the app has drawn the new screen), then calls
 * `onSettled` once with the new address. Reads only: nothing on the page is touched.
 */

export interface SoftNavOptions {
  /** How long the page must be quiet before the new screen counts as drawn. */
  quietMs?: number;
  /** The longest wait after an address change, even if the page keeps changing. */
  maxWaitMs?: number;
  /** At most this many re-checks per page load (apps that rewrite the address constantly). */
  maxChecks?: number;
}

export function watchSoftNavigation(
  win: Window & typeof globalThis,
  currentHref: () => string,
  onSettled: (href: string) => void,
  { quietMs = 800, maxWaitMs = 5000, maxChecks = 20 }: SoftNavOptions = {},
): () => void {
  let lastHref = currentHref();
  let quiet: ReturnType<typeof setTimeout> | undefined;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  let checks = 0;
  let stopped = false;

  const fire = () => {
    clearTimeout(quiet);
    clearTimeout(deadline);
    quiet = deadline = undefined;
    if (stopped || checks >= maxChecks) return;
    checks++;
    onSettled(currentHref());
  };

  // Any change: if the address moved, (re)start the quiet timer.
  const poke = () => {
    if (stopped) return;
    const href = currentHref();
    if (href !== lastHref) {
      lastHref = href;
      deadline ??= setTimeout(fire, maxWaitMs);
    }
    if (deadline === undefined) return;
    clearTimeout(quiet);
    quiet = setTimeout(fire, quietMs);
  };

  const observer = new win.MutationObserver(poke);
  observer.observe(win.document, { childList: true, subtree: true, characterData: true });
  win.addEventListener("popstate", poke);
  win.addEventListener("hashchange", poke);
  // The Navigation API (Chromium) also reports history.pushState from the page's own scripts.
  const nav = (win as unknown as { navigation?: EventTarget }).navigation;
  nav?.addEventListener("currententrychange", poke);

  return () => {
    stopped = true;
    clearTimeout(quiet);
    clearTimeout(deadline);
    observer.disconnect();
    win.removeEventListener("popstate", poke);
    win.removeEventListener("hashchange", poke);
    nav?.removeEventListener("currententrychange", poke);
  };
}
