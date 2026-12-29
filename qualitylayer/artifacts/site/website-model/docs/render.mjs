// Builds the docs part of the Website model into built/ (ignored by git): every guide of docs/docusaurus/docs and
// the README as a page, the licence, the blog and changelog pages kept in this folder, and the pictures they show.
//   node render.mjs
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, posix, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Marked } from "marked";
import { spansOf, withoutSpans } from "../../../../src/core/spans.ts";

const folder = dirname(fileURLToPath(import.meta.url));
const repository = resolve(folder, "../../../../..");
const built = join(folder, "built");
const guides = join(repository, "docs/docusaurus/docs");
/** Each guide's text by its path, and the README. The changelog reads GitHub Releases; its pages are kept here. */
const pages = { "readme.md": readFileSync(join(repository, "README.md"), "utf8") };
for (const name of readdirSync(guides, { recursive: true }).map((path) => path.replaceAll("\\", "/")).sort())
  if (name.endsWith(".mdx") && name !== "reference/changelog.mdx") pages[name] = readFileSync(join(guides, name), "utf8");
const assets = JSON.parse(readFileSync(join(folder, "assets.json"), "utf8"));
const escape = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");
const slug = (text) => withoutSpans(text, spansOf(text, /</, ">")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const filename = (key) => key === "memory.mdx" ? "index.html" : key.replace(/\.mdx?$/, ".html").replaceAll("/", "--");
const keyOf = (base) => Object.hasOwn(pages, `${base}.mdx`) ? `${base}.mdx` : null;
const groups = [
  ["Get started", ["intro", "install", "machines", "first-task", "work-in-your-agent", "agents/native", "agents/other"]],
  ["Workflow", ["steps/plan", "steps/implement", "steps/verify", "steps/pull-request"]],
  ["App and projects", ["app", "chat", "artifacts", "reference/code-health", "memory", "automations"]],
  ["Reference", ["reference/commands", "reference/settings", "reference/files", "reference/antivirus"]],
].map(([group, bases]) => [group, bases.map(keyOf).filter(Boolean)]);
const title = (key) => key === "readme.md" ? "README" : /^title: (.+)$/m.exec(pages[key])[1].replace(/^"|"$/g, "");
const navigation = (current) => groups.map(([group, keys]) => `<section><h2>${group}</h2>${keys.map((item) => `<a href="${filename(item)}"${item === current ? ' aria-current="page"' : ""}>${escape(title(item))}</a>`).join("")}${group === "Reference" ? `<a href="changelog.html"${current === "@changelog" ? ' aria-current="page"' : ""}>Changelog</a>` : ""}</section>`).join("");

/** A link in a guide: a relative .md/.mdx file or a /docs/ route becomes the model page that renders it. */
function destination(key, href) {
  const [path, anchor] = href.split("#");
  const hash = anchor ? `#${anchor}` : "";
  let target = null;
  if (/\.mdx?$/.test(path)) target = keyOf(posix.normalize(posix.join(posix.dirname(key), path)).replace(/\.mdx?$/, ""));
  else if (/^\/docs(?:\/|$)/.test(path)) target = keyOf(path.replace(/^\/docs\/?/, "").replace(/\/$/, "") || "intro");
  else if (path === "" && anchor) return hash;
  else if (path === "LICENSE") return `license-source.html${hash}`;
  else return href;
  return target ? `${filename(target)}${hash}` : "#retained-history";
}

// The docs kit (docs/docusaurus/src/components/kit) drawn as static HTML with the same icons, so a guide
// written with cards, steps, callouts, tabs, screenshots, a flow and next steps reads here as it does on the site.
const KIT = ["CardGroup", "Card", "Steps", "Step", "Tip", "Note", "Warning", "Tabs", "Tab", "Screenshot", "Flow", "NextSteps"];
const iconSource = join(repository, "docs/docusaurus/src/components/kit/icons.tsx");
const icons = existsSync(iconSource) ? Object.fromEntries([...readFileSync(iconSource, "utf8").matchAll(/^\s*"([a-z-]+)": (\[.*\]),$/gm)].map(([, name, nodes]) => [name, JSON.parse(nodes)])) : {};
function icon(name, size = 18) {
  if (!Object.hasOwn(icons, name)) throw new Error(`Docs kit icon is not in the kit: ${name}`);
  const nodes = icons[name].map(([tag, attrs]) => `<${tag}${Object.entries(attrs).map(([k, v]) => ` ${k}="${escape(v)}"`).join("")}/>`).join("");
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${nodes}</svg>`;
}
/** The end of a balanced {…} expression starting at `start`, skipping strings. */
function braceEnd(text, start) {
  let depth = 0;
  for (let at = start; at < text.length; at++) {
    const char = text[at];
    if (char === '"' || char === "'" || char === "`") {
      for (at++; at < text.length && text[at] !== char; at++) if (text[at] === "\\") at++;
    } else if (char === "{") depth++;
    else if (char === "}" && --depth === 0) return at;
  }
  throw new Error("Docs kit: an unclosed { in a component attribute");
}
/** Kit elements and the Markdown between them, as a tree. Fenced code is never read as a tag. */
function kitTree(source) {
  const fences = [...source.matchAll(/^[ \t]*```[\s\S]*?^[ \t]*```[ \t]*$/gm)].map((m) => [m.index, m.index + m[0].length]);
  const inFence = (at) => fences.some(([from, to]) => at >= from && at < to);
  const tag = new RegExp(`<(/?)(${KIT.join("|")})(?=[\\s/>])`, "g");
  let at = 0;
  const parse = (closing) => {
    const nodes = [];
    let text = "";
    while (at < source.length) {
      tag.lastIndex = at;
      let match = tag.exec(source);
      while (match && inFence(match.index)) { tag.lastIndex = match.index + 1; match = tag.exec(source); }
      if (!match) { text += source.slice(at); at = source.length; break; }
      text += source.slice(at, match.index);
      at = match.index + match[0].length;
      if (match[1]) {
        if (match[2] !== closing) throw new Error(`Docs kit: </${match[2]}> closes <${closing}>`);
        at = source.indexOf(">", at) + 1;
        if (text) nodes.push(text);
        return nodes;
      }
      if (text) nodes.push(text);
      text = "";
      const attrs = {};
      for (;;) {
        while (/\s/.test(source[at])) at++;
        if (source.startsWith("/>", at)) { at += 2; nodes.push({ name: match[2], attrs, children: [] }); break; }
        if (source[at] === ">") { at++; nodes.push({ name: match[2], attrs, children: parse(match[2]) }); break; }
        const name = /^[A-Za-z]+/.exec(source.slice(at))?.[0];
        if (!name) throw new Error(`Docs kit: unreadable attribute in <${match[2]}>`);
        at += name.length;
        if (source[at] !== "=") { attrs[name] = true; continue; }
        at++;
        if (source[at] === '"') { const end = source.indexOf('"', at + 1); attrs[name] = source.slice(at + 1, end); at = end + 1; }
        else if (source[at] === "{") { const end = braceEnd(source, at); attrs[name] = Function(`"use strict"; return (${source.slice(at + 1, end)});`)(); at = end + 1; }
        else throw new Error(`Docs kit: <${match[2]} ${name}> needs a quoted or {…} value`);
      }
    }
    if (closing) throw new Error(`Docs kit: <${closing}> is not closed`);
    if (text) nodes.push(text);
    return nodes;
  };
  return parse(null);
}
const dedent = (text) => {
  const lines = text.split("\n");
  const indent = Math.min(...lines.filter((line) => line.trim()).map((line) => /^ */.exec(line)[0].length));
  return Number.isFinite(indent) ? lines.map((line) => line.slice(indent)).join("\n") : text;
};

const output = [];
for (const [key, source] of Object.entries(pages)) {
  const headings = [];
  const parser = new Marked({ renderer: {
    heading({ tokens, depth }) {
      let text = this.parser.parseInline(tokens);
      const explicit = /\s*\{#([^}]+)\}$/.exec(text);
      text = text.replace(/\s*\{#[^}]+\}$/, "");
      const id = explicit?.[1] ?? slug(text);
      if (depth === 2) headings.push({ text, id });
      return `<h${depth} id="${id}">${text}</h${depth}>`;
    },
    link({ href, tokens }) {
      return `<a href="${escape(destination(key, href))}">${this.parser.parseInline(tokens)}</a>`;
    },
    image({ href, text }) {
      if (/\/img\/(?:app|diagrams|verify)\/[a-z-]+-(light|dark)\.(?:webp|svg|png)$/.test(href)) {
        const name = href.split("/").at(-1);
        return illustration(name, text);
      }
      return "";
    },
  }});
  const illustration = (name, text) => {
    if (!Object.hasOwn(assets, name)) throw new Error(`Docs image has no declared asset source: ${name}`);
    const theme = name.includes("-dark") ? "dark" : "light";
    return `<a class="ql-diagram" data-illustration-theme="${theme}" href="assets/${name}" target="_blank" rel="noopener noreferrer" aria-label="Open illustration full size: ${escape(text)}"><img src="assets/${name}" alt="${escape(text)}"><span>Open full size</span></a>`;
  };
  /** Markdown children: text without a blank line reads inline, as MDX does; anything else as blocks. */
  const markdown = (nodes) => {
    const only = nodes.length === 1 && typeof nodes[0] === "string" ? nodes[0] : null;
    if (only !== null && !only.includes("\n\n")) return parser.parseInline(only.trim());
    return nodes.map((node) => typeof node === "string" ? parser.parse(dedent(node)) : element(node)).join("");
  };
  let tabs = 0;
  const card = ({ title: name, icon: mark, href, tone }, body) => {
    const head = `<span class="kit-card-head">${mark ? `<span class="kit-icon${tone ? ` kit-${tone}` : ""}">${icon(mark)}</span>` : ""}<span class="kit-card-title">${escape(name)}</span>${href ? `<span class="kit-card-arrow">${icon("arrow-right", 15)}</span>` : ""}</span>${body ? `<span class="kit-card-body">${body}</span>` : ""}`;
    return href ? `<a class="kit-card kit-card-link" href="${escape(destination(key, href))}">${head}</a>` : `<div class="kit-card">${head}</div>`;
  };
  const callout = (type, label, mark, children) => `<div class="kit-callout kit-${type}" role="note"><span class="kit-callout-icon">${icon(mark, 17)}</span><div><span class="kit-sr">${label}: </span>${markdown(children)}</div></div>`;
  function element({ name, attrs, children }) {
    switch (name) {
      case "CardGroup": return `<div class="kit-cards kit-cols-${attrs.cols === 2 ? 2 : 3}">${children.filter((node) => typeof node !== "string" || node.trim()).map((node) => typeof node === "string" ? markdown([node]) : element(node)).join("")}</div>`;
      case "Card": return card(attrs, children.length ? markdown(children) : "");
      case "Steps": return `<ol class="kit-steps">${children.filter((node) => typeof node !== "string").map(element).join("")}</ol>`;
      case "Step": return `<li class="kit-step"><p class="kit-step-title">${escape(attrs.title)}</p>${children.length ? `<div class="kit-step-body">${markdown(children)}</div>` : ""}</li>`;
      case "Tip": return callout("tip", "Tip", "lightbulb", children);
      case "Note": return callout("note", "Note", "info", children);
      case "Warning": return callout("warning", "Warning", "triangle-alert", children);
      case "Tabs": {
        const items = children.filter((node) => typeof node !== "string");
        const id = `tabs-${++tabs}`;
        const list = items.map((item, index) => `<button type="button" role="tab" id="${id}-${index}" aria-controls="${id}-${index}-panel" aria-selected="${index === 0}" data-value="${escape(item.attrs.value)}">${escape(item.attrs.label)}</button>`).join("");
        const panels = items.map((item, index) => `<div class="kit-panel" role="tabpanel" id="${id}-${index}-panel" aria-labelledby="${id}-${index}"${index === 0 ? "" : " hidden"}>${markdown(item.children)}</div>`).join("");
        return `<div class="kit-tabs"${attrs.groupId ? ` data-group="${escape(attrs.groupId)}"` : ""}><div class="kit-tablist" role="tablist">${list}</div>${panels}</div>`;
      }
      case "Screenshot": {
        const caption = attrs.caption ? `<figcaption>${parser.parseInline(attrs.caption)}</figcaption>` : "";
        if (attrs.todo || !attrs.name) return `<figure class="kit-shot"><div class="kit-placeholder" role="img" aria-label="Picture to capture: ${escape(attrs.alt)}">${icon("image", 22)}<strong>Picture to capture</strong><span>${escape(attrs.todo ?? attrs.alt)}</span></div>${caption}</figure>`;
        return `<figure class="kit-shot">${["light", "dark"].map((theme) => illustration(`${attrs.name}-${theme}.webp`, attrs.alt)).join("")}${caption}</figure>`;
      }
      case "Flow": return `<figure class="kit-flow" aria-label="${escape(attrs.label)}">${attrs.nodes.map((node, index) => `${index > 0 ? `<span class="kit-flow-arrow" aria-hidden="true">${attrs.via?.[index - 1] ? `<span class="kit-flow-via">${escape(attrs.via[index - 1])}</span>` : ""}<span class="kit-flow-line"></span></span>` : ""}<span class="kit-flow-node"><span class="kit-icon${node.tone ? ` kit-${node.tone}` : ""}">${icon(node.icon)}</span><span class="kit-flow-label">${escape(node.label)}</span>${node.detail ? `<span class="kit-flow-detail">${escape(node.detail)}</span>` : ""}</span>`).join("")}</figure>`;
      case "NextSteps": return `<nav class="kit-next" aria-label="Next steps"><p class="kit-next-label">Next</p><div class="kit-cards kit-cols-${attrs.items.length === 2 ? 2 : 3}">${attrs.items.map((item) => card({ title: item.title, href: item.href }, parser.parseInline(item.text))).join("")}</div></nav>`;
      default: throw new Error(`Docs kit: no model for <${name}>`);
    }
  }
  let body = source.replace(/^---\n[\s\S]*?\n---\n/, "").replace('className="ql-film"', 'class="ql-film"').replaceAll("srcSet=", "srcset=");
  if (/\.mdx$/.test(key)) body = body.replace(/^import .*;\n/gm, "");
  if (key === "readme.md") body = body.replaceAll("docs/site/public/brand/", "assets/").replaceAll("docs/site/public/product/", "assets/product-").replaceAll("docs/docusaurus/static/img/diagrams/", "assets/").replaceAll("docs/img/", "assets/").replace(/<picture>\s*(<source[^>]*flow-pr-dark\.svg[^>]*>)\s*(<img[^>]*flow-pr-light\.svg[^>]*>)\s*<\/picture>/g, '<div class="docs-wide" role="region" aria-label="Workflow diagram" tabindex="0"><picture>$1$2</picture></div>');
  if (key === "readme.md") {
    body = body.replaceAll('href="LICENSE"', 'href="license-source.html"');
    const badges = { "Latest release": "readme-latest.svg", Downloads: "readme-downloads.svg", Stars: "readme-stars.svg" };
    body = body.replace(/<img\b[^>]*>/g, (image) => {
      const name = badges[/\balt="([^"]+)"/.exec(image)?.[1]];
      return name ? image.replace(/\bsrc="https:\/\/img\.shields\.io\/[^"]*"/, `src="assets/${name}"`) : image;
    });
  }
  if (!/^\s*# /.test(body)) body = `# ${title(key)}\n\n${body}`;
  const article = /\.mdx$/.test(key) ? kitTree(body).map((node) => typeof node === "string" ? parser.parse(dedent(node)) : element(node)).join("") : parser.parse(body);
  const nav = navigation(key);
  const toc = headings.map(({ text, id }) => `<a href="#${id}">${text}</a>`).join("");
  const theme = '<button type="button" class="theme-toggle" aria-label="Switch to dark"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.2A8.3 8.3 0 0 1 9.8 4a8.3 8.3 0 1 0 10.2 10.2Z"/></svg></button>';
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(title(key))} · Documentation model</title><meta name="description" content="Documentation review using QualityLayer’s existing Docusaurus palette and type, with selected current App illustrations."><link rel="stylesheet" href="docs.css"><script src="docs.js" defer></script></head><body><a class="skip" href="#main">Skip to main content</a><aside class="prototype-note">Local Docs model · Guide copy with selected current App illustrations. Example projects and people are fictional.</aside><header class="navbar"><a class="brand" href="intro.html">QualityLayer</a><a href="intro.html">Docs</a><button class="nav-toggle" type="button" aria-expanded="false" aria-controls="docs-nav">Browse docs</button>${theme}</header><div class="docs-layout"><nav id="docs-nav" class="docs-nav" aria-label="Docs sidebar">${nav}</nav><main id="main" tabindex="-1"><div class="breadcrumbs">Documentation</div><article id="docs-page" class="markdown" data-screen-label="${escape(title(key))}">${article}</article><footer><a href="intro.html">Overview</a> · <a href="reference--commands.html">Command reference</a><p id="retained-history">Historical changelog entries stay unchanged at their existing production URLs.</p></footer></main><nav class="toc" aria-label="On this page">${toc}</nav></div></body></html>\n`;
  output.push({ name: filename(key), text: html });
}
// These captured model states own their article bodies; the current guide renderer owns their shared navigation.
for (const name of ["changelog.html", "changelog-loading.html", "changelog-error.html", "changelog-history.html", "changelog-history-error.html"]) {
  const source = readFileSync(join(folder, name), "utf8");
  const sidebar = /(<nav\b[^>]*\bclass="docs-nav"[^>]*>)[\s\S]*?<\/nav>/g;
  if ([...source.matchAll(sidebar)].length !== 1) throw new Error(`Retained Docs model state needs one sidebar: ${name}`);
  let text = source.replace(sidebar, (_whole, opening) => `${opening}${navigation("@changelog")}</nav>`);
  if (["changelog-loading.html", "changelog-error.html"].includes(name)) {
    text = text.replace(/<nav\b[^>]*\bclass="toc"[^>]*>[\s\S]*?<\/nav>/, "");
  }
  output.push({ name, text });
}
const licence = readFileSync(join(repository, "LICENSE"), "utf8");
output.push({ name: "license-source.html", text: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Repository licence · Documentation model</title><meta name="description" content="The exact repository LICENSE, reproduced for source inspection without changing its terms."><link rel="stylesheet" href="docs.css"><script src="docs.js" defer></script></head><body><a class="skip" href="#main">Skip to main content</a><aside class="prototype-note">Local Website model · Exact repository licence text, not a new grant.</aside><header class="navbar"><a class="brand" href="intro.html">QualityLayer</a><a href="intro.html">Docs</a><button class="nav-toggle" type="button" aria-expanded="false" aria-controls="docs-nav">Browse docs</button></header><div class="docs-layout"><nav id="docs-nav" class="docs-nav" aria-label="Docs sidebar">${navigation(null)}</nav><main id="main" tabindex="-1"><article class="markdown" data-screen-label="Repository licence"><h1>Repository licence</h1><pre tabindex="0" aria-label="Exact repository LICENSE">${escape(licence)}</pre></article></main></div></body></html>\n` });

rmSync(built, { recursive: true, force: true });
mkdirSync(built);
cpSync(join(folder, "assets"), join(built, "assets"), { recursive: true });
for (const [name, source] of Object.entries(assets)) copyFileSync(join(repository, source), join(built, "assets", name));
for (const name of readdirSync(folder)) if (/\.(?:html|css|js)$/.test(name)) copyFileSync(join(folder, name), join(built, name));
for (const { name, text } of output) writeFileSync(join(built, name), text);
console.log(`Built ${output.length} docs pages.`);
