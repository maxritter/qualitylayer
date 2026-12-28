import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetricsFilter } from "./metrics-privacy.js";
import { PUBLIC_PAGES } from "./seo";

afterEach(() => vi.unstubAllGlobals());

const filter = createMetricsFilter(Object.keys(PUBLIC_PAGES));
const at = (path: string, referrer = "") => {
  vi.stubGlobal("location", new URL(path, "https://qualitylayer.dev"));
  vi.stubGlobal("document", { referrer });
};

describe.each(["pageview", "vital"])("%s URL privacy", (type) => {
  it.each(["/s/FAKE-SHARE#FAKE-KEY", "/shared", "/billing?code=FAKE-CODE", "/billing?add=updates", "/checkout/success?checkout_id=FAKE-ID", "/open/ask/FAKE-TASK/FAKE-ASK", "/invite/FAKE-TOKEN", "/unknown/FAKE-TOKEN"])("drops %s before a request", (path) => {
    at(path);
    expect(filter({ type, url: location.href })).toBeNull();
  });

  it("checks both the current page and a delayed event after navigation", () => {
    at("/inside");
    const delayedPrivate = { type, url: "https://qualitylayer.dev/s/FAKE-SHARE#FAKE-KEY" };
    expect(filter(delayedPrivate)).toBeNull();
    const publicEvent = { type, url: location.href };
    at("/billing?code=FAKE-CODE");
    expect(filter(publicEvent)).toBeNull();
    at("/download");
    expect(filter(publicEvent)?.url).toBe("https://qualitylayer.dev/inside");
  });
});
