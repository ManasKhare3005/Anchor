/**
 * Test-only entry: the content script's own page work, bundled into one classic script exposing
 * `window.AnchorContent`, so the large-page test can time it inside a real page. Never shipped.
 */
export { capture, classifySite, indexPage, match } from "@anchor/matcher";
export { parseStore } from "../src/store.ts";
export { adaptFromStore, adaptPause } from "../src/content/adapt/run.ts";
export { pageReport } from "../src/content/check.ts";
export { lookalikeWarning } from "../src/content/lookalike.ts";
