// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Metrics } from "./App";

let root: Root;
let container: HTMLDivElement;
const calls: Record<string, unknown[][]> = {};

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  for (const name of ["va", "si"]) {
    calls[name] = [];
    vi.stubGlobal(name, (...args: unknown[]) => calls[name].push(args));
  }
  vi.spyOn(document.head, "appendChild").mockImplementation((node) => node);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function show(path: string) {
  history.replaceState({}, "", path);
  await act(async () => root.render(<BrowserRouter><Metrics /></BrowserRouter>));
}

describe("actual React SDK registrations", () => {
  it("registers the privacy callback with BOTH installed SDKs before their scripts load", async () => {
    await show("/inside?FAKE-QUERY#FAKE-FRAGMENT");
    for (const [sdk, type] of [["va", "pageview"], ["si", "vital"]]) {
      const registration = calls[sdk].find(([action]) => action === "beforeSend");
      expect(registration, sdk).toBeDefined();
      const callback = registration![1] as (event: { type: string; url: string }) => { url: string } | null;
      expect(callback({ type, url: location.href })).toMatchObject({ url: `${location.origin}/inside` });
      history.replaceState({}, "", "/s/FAKE-SHARE#FAKE-KEY");
      expect(callback({ type, url: `${location.origin}/inside` })).toBeNull();
      history.replaceState({}, "", "/inside");
    }
    expect(document.head.appendChild).toHaveBeenCalledTimes(2);
    for (const [script] of vi.mocked(document.head.appendChild).mock.calls) {
      expect((script as HTMLScriptElement).dataset.route).toBeUndefined();
    }
  });
});
