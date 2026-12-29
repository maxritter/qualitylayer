import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { runInNewContext } from "node:vm";
import { afterEach, describe, expect, it } from "vitest";
import { injectDocusaurusAnalytics } from "./inject-docusaurus-analytics.mjs";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

const page = (head = "", body = '<div id="__docusaurus"><p>Article</p></div>') => `<!doctype html><html><head><meta name="generator" content="Docusaurus v3.10.2">${head}</head><body>${body}</body></html>`;
async function bootstrap() {
  const root = await fixture({ "docs/install.html": page(), "blog/example.html": page() });
  const { asset } = await injectDocusaurusAnalytics(root);
  return readFile(path.join(root, asset), "utf8");
}

async function fixture(files: Record<string, string>) {
  const root = await mkdtemp(path.join(tmpdir(), "ql-docs-analytics-"));
  roots.push(root);
  for (const [name, content] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(root, name)), { recursive: true });
    await writeFile(path.join(root, name), content);
  }
  return root;
}

describe("external analytics bootstrap", () => {
  it("installs the shared privacy callback before the first script and rejects private navigation", async () => {
    const window: { va?: (...args: unknown[]) => void; vaq?: IArguments[] } = {};
    const location = new URL("https://qualitylayer.dev/docs/install?FAKE-QUERY#FAKE-FRAGMENT");
    const document = {
      referrer: "https://qualitylayer.dev/",
      querySelector: () => null,
      createElement: () => ({}),
      head: { appendChild: () => expect(window.vaq?.[0]?.[0]).toBe("beforeSend") },
    };
    runInNewContext(await bootstrap(), { window, document, location, URL, Set });
    const callback = window.vaq![0][1] as (event: { type: string; url: string }) => { url: string } | null;
    expect(callback({ type: "pageview", url: location.href })).toMatchObject({ url: "https://qualitylayer.dev/docs/install" });
    location.href = "https://qualitylayer.dev/s/FAKE-SHARE#FAKE-KEY";
    expect(callback({ type: "pageview", url: location.href })).toBeNull();
    location.href = "https://qualitylayer.dev/blog/example";
    expect(callback({ type: "pageview", url: location.href })?.url).toBe(location.href);
    document.referrer = "https://external.invalid/?FAKE-REFERRER";
    expect(callback({ type: "pageview", url: location.href })).toBeNull();
  });
});
