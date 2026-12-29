import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const html = readFileSync(new URL("./index.html", import.meta.url), "utf8");

describe("static marketing shell", () => {
  it("loads only what it hosts itself: no inline script, no third-party fonts", () => {
    expect(html).not.toMatch(/<script>/i);
    expect(html).not.toContain("fonts.googleapis.com");
    expect(html).toContain("/fonts/geist-latin.woff2");
  });
});
