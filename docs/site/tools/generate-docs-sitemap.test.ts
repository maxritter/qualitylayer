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
});
