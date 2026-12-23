#!/usr/bin/env node
// Captures the blog into the docs model: the list and every post as the docs site renders them, with the
// styles they use and their pictures. Start the docs (`npm start` in docs/docusaurus), then run:
//   node qualitylayer/artifacts/site/website-model/docs/capture-blog.mjs http://127.0.0.1:3000
import { copyFileSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const folder = dirname(fileURLToPath(import.meta.url));
const repository = resolve(folder, "../../../../..");
const base = process.argv[2] ?? "http://127.0.0.1:3000";
const { chromium } = createRequire(join(repository, "qualitylayer/package.json"))("@playwright/test");

/** Runs in the page: its main part and every style rule that applies to it, scoped so the guides' styles cannot win. */
function capture() {
  const main = document.querySelector("main");
  const STATE = /::?(?:before|after|hover|focus-visible|focus|active|marker|selection|not\([^)]*\))/g;
  const inMain = (selector) => {
    try { return main.matches(selector) || Boolean(main.querySelector(selector)); } catch { return false; }
  };
  const scoped = (selector) => {
    const [, theme = "", rest = ""] = /^(?:html|:root)?(\[data-theme="?\w+"?\])?\s*(.*)$/.exec(selector) ?? [];
    if (/^(?::root|html|body)/.test(selector) && !rest.replace(/^(?::root|html|body)/, "").trim()) return `${theme} #blog-model`.trim();
    return rest && inMain(rest.replace(STATE, "") || "*") ? `${theme} #blog-model ${rest}`.trim() : null;
  };
  const collect = (rules) => [...rules].flatMap((rule) => {
    if (rule instanceof CSSMediaRule) {
      const inner = collect(rule.cssRules);
      return inner.length && !/prefers-color-scheme|print/.test(rule.conditionText) ? [`@media ${rule.conditionText}{${inner.join("")}}`] : [];
    }
    if (!(rule instanceof CSSStyleRule)) return [];
    const selectors = rule.selectorText.split(/,(?![^(]*\))/).map((one) => scoped(one.trim())).filter(Boolean);
    return selectors.length ? [`${selectors.join(",")}{${rule.style.cssText}}`] : [];
  });
  return { title: document.title.replace(/ \| QualityLayer$/, ""), description: document.querySelector('meta[name="description"]').content, main: main.outerHTML, css: [...document.styleSheets].flatMap((sheet) => collect(sheet.cssRules)).join("\n") };
}

const posts = readdirSync(join(repository, "docs/docusaurus/blog")).filter((file) => /\.mdx?$/.test(file)).map((file) => /^slug: (.+)$/m.exec(readFileSync(join(repository, "docs/docusaurus/blog", file), "utf8"))[1]);
const assets = Object.fromEntries(Object.entries(JSON.parse(readFileSync(join(folder, "assets.json"), "utf8"))).filter(([name]) => !name.startsWith("blog-")));
for (const old of readdirSync(folder).filter((name) => /^blog(--.+)?\.html$/.test(name))) unlinkSync(join(folder, old));
for (const old of readdirSync(join(folder, "assets")).filter((name) => name.startsWith("blog-"))) unlinkSync(join(folder, "assets", old));

/** A picture of the site under its flat name in the model's assets folder. */
function asset(path) {
  const name = `blog-${path.replace(/^\/img\/(?:blog\/)?/, "").replaceAll("/", "-")}`;
  assets[name] = `docs/docusaurus/static${path}`;
  copyFileSync(join(repository, assets[name]), join(folder, "assets", name));
  return `assets/${name}`;
}

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, colorScheme: "light" });
  for (const [route, name] of [["/blog", "blog.html"], ...posts.map((slug) => [`/blog/${slug}`, `blog--${slug}.html`])]) {
    await page.goto(base + route, { waitUntil: "networkidle" });
    const { title, description, main, css } = await page.evaluate(capture);
    const body = main
      .replace(/\b(src|href)="(\/img\/[^"]+)"/g, (_whole, attribute, path) => `${attribute}="${asset(path)}"`)
      .replace(/\b(src|href)="[^"]*\/assets\/images\/([\w-]+?)-[0-9a-f]{32}(\.\w+)"/g, (_whole, attribute, file, type) => `${attribute}="${asset(`/img/authors/${file}${type}`)}"`)
      .replace(/href="\/blog"/g, 'href="blog.html"')
      .replace(/href="\/blog\/([\w-]+)"/g, 'href="blog--$1.html"')
      .replace(/href="\/docs\/changelog"/g, 'href="changelog.html"')
      .replace(/href="\/docs\/factories"/g, 'href="factories--index.html"');
    writeFileSync(join(folder, name), `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title} · Blog model</title><meta name="description" content="${description}"><link rel="stylesheet" href="docs.css"><style>${css}</style><script src="docs.js" defer></script></head><body><aside class="prototype-note">Local Blog model · Captured from the docs site. The App pictures show a fictional project.</aside><header class="navbar"><a class="brand" href="intro.html">QualityLayer</a><a href="intro.html">Docs</a><a href="blog.html">Blog</a><button type="button" class="theme-toggle" aria-label="Switch to dark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2Z"/></svg></button></header><div id="blog-model">${body}</div></body></html>\n`);
    console.log(`Captured ${name}`);
  }
} finally {
  await browser.close();
}
writeFileSync(join(folder, "assets.json"), `${JSON.stringify(Object.fromEntries(Object.entries(assets).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`);
