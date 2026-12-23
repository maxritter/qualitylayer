import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { generateDocsSitemap } from "./generate-docs-sitemap.mjs";

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true }))); });

async function fixture() {
  const root = await mkdtemp(path.join(tmpdir(), "ql-seo-"));
  roots.push(root);
  await mkdir(path.join(root, "docs"));
  await mkdir(path.join(root, "blog"));
  const page = (canonical: string, noindex = false) => `<html><head><link href="https://qualitylayer.dev${canonical}" rel="canonical">${noindex ? '<meta content="noindex" name="robots">' : ""}</head><body></body></html>`;
  await writeFile(path.join(root, "docs.html"), page("/docs"));
  await writeFile(path.join(root, "docs/install.html"), page("/docs/install"));
  return { root, page };
}

describe("documentation sitemap from final HTML", () => {
  it("includes every canonical doc and article, and omits unindexable pages", async () => {
    const { root, page } = await fixture();
    await writeFile(path.join(root, "blog.html"), page("/blog"));
    await writeFile(path.join(root, "blog/retained-article.html"), page("/blog/retained-article"));
    await writeFile(path.join(root, "docs/private.html"), page("/docs/private", true));
    await writeFile(path.join(root, "docs/no-canonical.html"), "<h1>No canonical</h1>");
    const urls = await generateDocsSitemap(root);
    expect(urls).toEqual(["/blog", "/blog/retained-article", "/docs", "/docs/install"].map((p) => `https://qualitylayer.dev${p}`));
    const xml = await readFile(path.join(root, "docs/sitemap.xml"), "utf8");
    expect(xml.match(/<loc>/g)).toHaveLength(4);
    expect(xml).not.toContain("private");
  });

  it("lists articles with their date and leaves blog listings out", async () => {
    const { root, page } = await fixture();
    const article = `<html><head><link href="https://qualitylayer.dev/blog/dated" rel="canonical"><meta property="article:published_time" content="2025-12-13T00:00:00.000Z"></head></html>`;
    await writeFile(path.join(root, "blog/dated.html"), article);
    await mkdir(path.join(root, "blog/tags"), { recursive: true });
    await mkdir(path.join(root, "blog/page"), { recursive: true });
    await writeFile(path.join(root, "blog/tags.html"), page("/blog/tags"));
    await writeFile(path.join(root, "blog/tags/hooks.html"), page("/blog/tags/hooks"));
    await writeFile(path.join(root, "blog/page/2.html"), page("/blog/page/2"));
    await writeFile(path.join(root, "blog/archive.html"), page("/blog/archive"));
    await writeFile(path.join(root, "blog/authors.html"), page("/blog/authors"));
    const urls = await generateDocsSitemap(root);
    expect(urls).toEqual(["/blog/dated", "/docs", "/docs/install"].map((p) => `https://qualitylayer.dev${p}`));
    const xml = await readFile(path.join(root, "docs/sitemap.xml"), "utf8");
    expect(xml).toContain("<loc>https://qualitylayer.dev/blog/dated</loc><lastmod>2025-12-13</lastmod>");
  });

  it("fails the build on a collapsed sitemap or a canonical that does not resolve to its file", async () => {
    const { root, page } = await fixture();
    await rm(path.join(root, "docs/install.html"));
    await expect(generateDocsSitemap(root)).rejects.toThrow("incomplete");
    await writeFile(path.join(root, "docs/install.html"), page("/"));
    await expect(generateDocsSitemap(root)).rejects.toThrow("Canonical does not match");
  });
});
