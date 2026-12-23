import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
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

describe("Docusaurus analytics post-build injection", () => {
  it("covers docs, blog, entry, nested, paginated, tag and search HTML without changing article or inline script bytes", async () => {
    const original = page('<script>window.example = "unchanged";</script><link rel="canonical" href="https://qualitylayer.dev/blog/model">');
    const names = ["docs.html", "docs/install.html", "docs/steps/verify.html", "blog.html", "blog/model.html", "blog/page/2.html", "blog/tags/models/index.html", "search.html"];
    const root = await fixture(Object.fromEntries(names.map((name) => [name, original])));
    const result = await injectDocusaurusAnalytics(root);
    expect(result.injected).toBe(names.length);
    expect(result.asset).toMatch(/^\/assets\/docusaurus-analytics-[a-f0-9]{16}\.js$/);
    const source = await readFile(path.join(root, result.asset), "utf8");
    expect(source).toContain("createMetricsFilter");
    expect(source).toContain('"/docs/install"');
    expect(source).toContain('"/blog/tags/models"');
    const tag = `<script defer src="${result.asset}"></script>`;
    for (const name of names) {
      const html = await readFile(path.join(root, name), "utf8");
      expect(html).toContain(`${tag}</head>`);
      expect(html.replace(tag, "")).toBe(original);
    }
  });

  it("is idempotent and leaves Vite pages, non-HTML files and already tracked Docusaurus pages alone", async () => {
    const untouched = {
      "index.html": '<html><head><script type="module" src="/assets/website-example.js"></script></head></html>',
      "pricing.html": "<html><head></head><body>Pricing</body></html>",
      "blog/rss.xml": "<rss>unchanged</rss>",
      "blog/feed.json": '{"items":[]}',
      "blog/existing.html": page('<script defer src="/_vercel/insights/script.js?existing=1"></script>'),
      "docs/existing.html": page('<script defer src="https://va.vercel-scripts.com/v1/script.js"></script>'),
      "docs/v2.html": page('<script defer src="/va/script.js"></script>'),
      "docs/vite.html": page('<script type="module" src="/assets/website-example.js"></script>'),
    };
    const root = await fixture({ ...untouched, "docs/new.html": page() });
    expect((await injectDocusaurusAnalytics(root)).injected).toBe(1);
    const first = await readFile(path.join(root, "docs/new.html"), "utf8");
    expect((await injectDocusaurusAnalytics(root)).injected).toBe(0);
    expect(await readFile(path.join(root, "docs/new.html"), "utf8")).toBe(first);
    for (const [name, content] of Object.entries(untouched)) expect(await readFile(path.join(root, name), "utf8")).toBe(content);
    expect((await readdir(path.join(root, "assets"))).length).toBe(1);
  });

  it("checks actual script elements, rather than analytics URLs in article examples", async () => {
    const root = await fixture({ "blog/example.html": page("", '<pre>&lt;script src="/_vercel/insights/script.js"&gt;&lt;/script&gt;</pre>') });
    expect((await injectDocusaurusAnalytics(root)).injected).toBe(1);
  });

  it("recognizes unquoted attributes and does not reserialize generated HTML", async () => {
    const original = '<!doctype html><HTML><HEAD><META content="Docusaurus v3.10.2" name=generator></HEAD><BODY>Keep &amp; &#39; bytes</BODY></HTML>';
    const root = await fixture({ "blog/model.html": original });
    const { asset } = await injectDocusaurusAnalytics(root);
    const html = await readFile(path.join(root, "blog/model.html"), "utf8");
    expect(html.replace(`<script defer src="${asset}"></script>`, "")).toBe(original);
  });

  it("fails before writing any pages when the Docusaurus head template changes", async () => {
    const root = await fixture({ "docs/a.html": page(), "docs/b.html": '<html><head><meta name="generator" content="Docusaurus"><body>Missing closing head</body></html>' });
    await expect(injectDocusaurusAnalytics(root)).rejects.toThrow("no closing head");
    expect(await readFile(path.join(root, "docs/a.html"), "utf8")).toBe(page());
  });
});

describe("external analytics bootstrap", () => {
  it("initializes Vercel's queue before loading one tracker and leaves automatic route tracking enabled", async () => {
    const window: { va?: (...args: unknown[]) => void; vaq?: IArguments[] } = {};
    const scripts: Record<string, unknown>[] = [];
    const document = {
      querySelector: () => scripts[0] ?? null,
      createElement: () => ({}),
      head: { appendChild: (script: Record<string, unknown>) => {
        expect(typeof window.va).toBe("function");
        scripts.push(script);
      } },
    };
    const source = await bootstrap();
    runInNewContext(source, { window, document });
    window.va?.("event", { name: "example" });
    expect(Array.from(window.vaq?.[0] ?? [])[0]).toBe("beforeSend");
    expect(Array.from(window.vaq?.[1] ?? [])).toEqual(["event", { name: "example" }]);
    runInNewContext(source, { window, document });
    expect(scripts).toEqual([{ defer: true, src: "/_vercel/insights/script.js" }]);
    // A manual pageview or disableAutoTrack would duplicate or suppress Vercel's history tracking.
    expect(window.vaq?.filter((args) => args[0] === "event")).toHaveLength(1);
    expect(window.vaq?.filter((args) => args[0] === "beforeSend")).toHaveLength(2);
  });

  it("preserves an existing queue function and does not load another tracker", async () => {
    const va = () => {};
    const window = { va };
    runInNewContext(await bootstrap(), { window, document: { querySelector: () => ({ src: "/_vercel/insights/script.js" }) } });
    expect(window.va).toBe(va);
  });

  it("leaves an already running tracker alone after client navigation", async () => {
    const window = { vai: true };
    runInNewContext(await bootstrap(), { window });
  });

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
