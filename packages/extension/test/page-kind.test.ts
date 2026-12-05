import { describe, expect, it } from "vitest";
import { isWebPage } from "../src/content/page-kind.ts";

// Only `contentType` is read; jsdom can't build text/plain or JSON documents.
const doc = (contentType: string) => ({ contentType }) as Document;

describe("isWebPage", () => {
  it("is true for HTML and XHTML pages", () => {
    expect(isWebPage(doc("text/html"))).toBe(true);
    expect(isWebPage(doc("application/xhtml+xml"))).toBe(true);
  });

  it("is false for files the browser merely shows", () => {
    for (const t of [
      "text/plain",
      "application/json",
      "application/xml",
      "text/xml",
      "image/svg+xml",
      "image/png",
    ]) {
      expect(isWebPage(doc(t)), t).toBe(false);
    }
  });
});
