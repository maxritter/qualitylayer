import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { withoutNotes } from "../../../../src/core/spans.ts";

const folder = dirname(fileURLToPath(import.meta.url));
const content = JSON.parse(readFileSync(join(folder, "changelog-content.json"), "utf8"));
const escape = value => String(value).replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const parser = new Marked({ renderer: {
  html({ text }) { return escape(text); },
  heading({ depth, tokens }) {
    const level = Math.min(6, Math.max(3, depth + 1));
    return `<h${level}>${this.parser.parseInline(tokens)}</h${level}>`;
  },
  link({ href, tokens }) {
    const text = this.parser.parseInline(tokens);
    return /^(https?:\/\/|mailto:)/i.test(href) ? `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
  },
} });
const anchor = version => version.toLowerCase().replace(/[^a-z0-9_ -]/g, "").replace(/ /g, "-");
function release(row, latest = false) {
  const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "UTC" }).format(new Date(row.published));
  return `<section class="cl-rel${latest ? " cl-latest" : ""}" data-screen-label="Release ${escape(row.version)}"><header class="cl-version"><h2 id="${anchor(row.version)}" tabindex="-1">${escape(row.version)}</h2><p class="cl-published"><time datetime="${escape(row.published)}">Published ${date} UTC</time></p></header>${parser.parse(withoutNotes(row.body).trim())}</section>`;
}
const current = content.releases.filter(row => Number(row.version.split(".")[0]) >= 12);
const legacy = content.releases.filter(row => Number(row.version.split(".")[0]) < 12);
const states = { ready: "Published notes", loading: "Loading", error: "Unavailable", history: "Older history", "history-error": "Older history unavailable" };
const busy = `<div class="cl-state cl-loading" role="status" aria-live="polite"><p>Loading release notes…</p><div class="cl-loading-lines" aria-hidden="true"><span></span><span></span><span></span></div></div>`;
const problem = `<div class="cl-state" role="alert"><p><strong>Release notes could not be loaded.</strong></p><p>Try again, or <a href="${content.source}" target="_blank" rel="noopener noreferrer">read the published notes on GitHub</a>.</p><button class="cl-retry" type="button">Retry</button></div>`;
const olderProblem = `<div class="cl-older-problem" role="alert"><p>Earlier releases could not be loaded. The notes above are still available.</p><button class="cl-retry-older" type="button">Retry earlier releases</button></div>`;
const loadOlder = `<button class="cl-load-older" type="button">Load earlier releases</button>`;
const historyNote = `<p class="cl-history-note">Selected published releases for this local preview. <a href="${content.source}" target="_blank" rel="noopener noreferrer">See the complete history on GitHub</a>.</p>`;
function releases(state) {
  return `${current.map((row, index) => release(row, index === 0)).join("\n")}<h2 id="earlier-releases" tabindex="-1">Earlier releases</h2><details class="cl-history"${state.startsWith("history") ? " open" : ""}><summary>Pilot Shell release history</summary>${historyNote}${release(legacy[0])}<div id="older-releases" tabindex="-1">${state === "history" ? release(legacy[1]) : state === "history-error" ? olderProblem : loadOlder}</div></details>`;
}
const inert = html => html.replaceAll(' id="', ' data-cl-id="');
const templates = `<template id="cl-loaded-template">${inert(releases("ready"))}</template><template id="cl-loading-template">${busy}</template><template id="cl-error-template">${problem}</template><template id="cl-history-template">${inert(releases("history"))}</template><template id="cl-history-error-template">${inert(releases("history-error"))}</template><template id="cl-older-template">${inert(release(legacy[1]))}</template>`;
// The page around the notes comes from the built intro guide: run render.mjs first.
const shell = readFileSync(join(folder, "built/intro.html"), "utf8");
for (const state of Object.keys(states)) {
  const article = `<article id="docs-page" class="markdown" data-screen-label="Native changelog"><h1 id="changelog" tabindex="-1">Changelog</h1><p>Notable changes to QualityLayer and its predecessor, Pilot Shell.</p><div id="release-content" aria-busy="${state === "loading"}">${state === "loading" ? busy : state === "error" ? problem : releases(state)}</div><p class="cl-source"><a href="${content.source}" target="_blank" rel="noopener noreferrer">Published releases on GitHub</a></p></article>`;
  const note = `<aside class="prototype-note cl-preview-note"><span>Local changelog proposal · Real, selected public releases</span><label for="changelog-state">State <select id="changelog-state">${Object.entries(states).map(([value, label]) => `<option value="${value}"${value === state ? " selected" : ""}>${label}</option>`).join("")}</select></label></aside>`;
  const toc = `<nav class="toc" aria-label="On this page">${current.map(row => `<a href="#${anchor(row.version)}">${escape(row.version)}</a>`).join("")}<a href="#earlier-releases">Earlier releases</a></nav>`;
  const footer = `<footer><a href="intro.html">Overview</a> · <a href="reference--commands.html">Command reference</a><details class="cl-model-notes"><summary>What this shows</summary><p>Restore the native changelog at /docs/changelog with the pre-12.2 version-and-date layout. GitHub Releases remains the only source of published release wording and dates. These selected entries were captured on ${escape(content.captured)}; they are preview data, not a second release-note source.</p><p>Loading, Retry and older-history controls simulate their outcomes locally. Nothing is fetched or sent. The complete production feed and pagination are outside this design prototype. Desktop and phone retain the existing documentation shell, themes and keyboard navigation.</p><p>Visual source: 73876b298^, docs/docusaurus/plugins/changelog.cjs and the .cl-* rules in src/css/custom.css. ENERGY 1 · RHYTHM 2 · MOTION 1: a quiet reading surface, with release version and publication time in the historical metadata column.</p></details></footer>`;
  const html = shell.replace(/<title>[\s\S]*?<\/title>/, "<title>Changelog · Documentation model</title>")
    .replace(/<meta name="description"[^>]*>/, '<meta name="description" content="Native changelog restoration with GitHub release notes and dates, loading, retry and earlier history.">')
    .replace("</head>", '<link rel="stylesheet" href="changelog.css"><script src="changelog.js" defer></script></head>')
    .replace(/<aside class="prototype-note">[\s\S]*?<\/aside>/, note)
    .replace(/<article id="docs-page"[\s\S]*?<\/article>/, article)
    .replace(/<footer>[\s\S]*?<\/footer>/, footer)
    .replace(/<nav class="toc"[\s\S]*?<\/nav>/, toc)
    .replace('href="intro.html" aria-current="page"', 'href="intro.html"')
    .replace('</section></nav><main', '<a href="changelog.html" aria-current="page">Changelog</a></section></nav><main')
    .replace("</body>", `${templates}</body>`);
  const file = state === "ready" ? "changelog.html" : `changelog-${state}.html`;
  writeFileSync(join(folder, file), html);
  console.log(file);
}
