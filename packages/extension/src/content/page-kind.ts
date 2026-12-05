/**
 * Is this document a web page Anchor should work on? Since D-020 the content script starts on
 * every http(s) document, including plain text, JSON, XML, SVG and images, which the browser shows
 * as documents too. Those are files, not pages: Anchor leaves them exactly as they are.
 */
const WEB_PAGES = new Set(["text/html", "application/xhtml+xml"]);

export function isWebPage(doc: Document): boolean {
  return WEB_PAGES.has(doc.contentType.toLowerCase());
}
