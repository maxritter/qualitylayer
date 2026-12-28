import { readFile, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { ARTIFACT_FOLDER_MAX_FILES } from "./format.ts"
import { isGenerated } from "./page-units.ts"

export const DRAFT_SCRIPT = "ql-draft.js"
export const DRAFT_STYLE = "ql-draft.css"

// The editable configuration stays outside generated bundles in every source-export draft.
export const DRAFT_SCRIPT_SOURCE = `// Edit this draft's copy here; leave the generated bundles unchanged.
// page is the page's body data-route. Use a unique selector and the exact existing text.
// Example: { page: "/", selector: "#hero-h span", expect: "with you in the loop", text: "your new words" }
window.QL_DRAFT_CHANGES = { text: [] };

(function () {
  "use strict";
  const root = document.getElementById("root");
  const changes = window.QL_DRAFT_CHANGES && window.QL_DRAFT_CHANGES.text;
  if (!root || !Array.isArray(changes) || changes.length === 0) return;
  function route() {
    const canonical = document.querySelector('link[rel="canonical"]');
    try { if (canonical) return new URL(canonical.href, document.baseURI).pathname; } catch (_) {}
    return document.body.dataset.route || "/";
  }
  const valid = changes.length <= 32 && changes.every(function (change) {
    return change && typeof change.page === "string" &&
      typeof change.selector === "string" && change.selector.length <= 512 &&
      typeof change.expect === "string" && change.expect.trim().length > 0 && change.expect.length <= 4096 &&
      typeof change.text === "string" && change.text.length <= 4096;
  });
  let scheduled = false;
  let frame = 0;
  let observer;
  const applied = new WeakSet();
  const words = function (text) { return text.replace(/\\s+/g, " ").trim(); };
  // A selector that matches nothing yet names content that mounts later (a closed accordion, a
  // tab): the change waits and applies when it opens, so it is not a mismatch.
  function status(count, waiting) {
    let note = document.querySelector("[data-ql-draft-status]");
    if (!count && !waiting) { if (note) note.remove(); return; }
    if (!note) {
      note = document.createElement("span");
      note.dataset.qlDraftStatus = "";
      note.setAttribute("role", "status");
      note.style.marginLeft = "12px";
      const host = document.querySelector(".source-preview");
      if (!host) return;
      host.appendChild(note);
    }
    const said = [];
    if (count) said.push(count + " draft text change(s) could not be matched. Check the selector and original text.");
    if (waiting) said.push(waiting + " draft text change(s) apply when their content is opened.");
    note.dataset.qlDraftStatus = count ? "unmatched" : "waiting";
    note.textContent = said.join(" ");
  }
  function apply() {
    scheduled = false;
    frame = 0;
    if (!valid) { status(1, 0); return; }
    let missed = 0;
    let waiting = 0;
    for (const change of changes) {
      if (change.page !== route()) continue;
      if (words(change.expect) === words(change.text)) continue;
      let targets;
      try { targets = root.querySelectorAll(change.selector); }
      catch (_) { missed++; continue; }
      if (targets.length === 0) { waiting++; continue; }
      if (targets.length !== 1) { missed++; continue; }
      const walker = document.createTreeWalker(targets[0], NodeFilter.SHOW_TEXT);
      const matches = [];
      let already = false;
      let node;
      while ((node = walker.nextNode())) {
        if (words(node.nodeValue || "") === words(change.expect)) matches.push(node);
        if (words(node.nodeValue || "") === words(change.text) && (change.text.trim() || applied.has(node))) already = true;
      }
      if (matches.length === 1) {
        const original = matches[0].nodeValue || "";
        const next = (original.match(/^\\s*/) || [""])[0] + change.text + (original.match(/\\s*$/) || [""])[0];
        if (original !== next) matches[0].nodeValue = next;
        applied.add(matches[0]);
      } else if (!already) missed++;
    }
    status(missed, waiting);
  }
  function queue() {
    if (scheduled) return;
    scheduled = true;
    frame = requestAnimationFrame(apply);
  }
  if (!valid) { status(1, 0); return; }
  if (changes.every(function (change) { return words(change.expect) === words(change.text); })) return;
  observer = new MutationObserver(queue);
  observer.observe(root, { childList: true, subtree: true, characterData: true });
  observer.observe(document.head, { childList: true, subtree: true, attributes: true, attributeFilter: ["href"] });
  window.addEventListener("pagehide", function () { observer.disconnect(); if (frame) cancelAnimationFrame(frame); }, { once: true });
  apply();
})();
`

/** Source exports remain generated; drafts gain small, readable copy and style files. */
export async function addSourceAuthoring(dir: string, files: readonly string[]): Promise<boolean> {
  const pages: { file: string; html: string }[] = []
  for (const file of files.filter((file) => !file.includes("/") && file.endsWith(".html"))) {
    const html = await readFile(join(dir, file), "utf8")
    if (isGenerated(html)) pages.push({ file, html })
  }
  if (pages.length === 0) return false
  if (
    files.includes(DRAFT_SCRIPT) &&
    files.includes(DRAFT_STYLE) &&
    (await readFile(join(dir, DRAFT_SCRIPT), "utf8")).includes("window.QL_DRAFT_CHANGES")
  )
    return true
  if (files.length + 3 > ARTIFACT_FOLDER_MAX_FILES)
    throw new Error("The editable draft layer would exceed the artifact file cap")
  for (const file of [DRAFT_SCRIPT, DRAFT_STYLE]) {
    if (files.includes(file))
      throw new Error(
        `The copied source already uses ${file}; keep its existing authoring files instead of replacing them`,
      )
  }
  await writeFile(join(dir, DRAFT_SCRIPT), DRAFT_SCRIPT_SOURCE)
  await writeFile(
    join(dir, DRAFT_STYLE),
    "/* Styles for this draft. The generated source styles remain unchanged. */\n",
  )
  for (const page of pages) {
    const html = page.html
      .replace(/<\/head\s*>/i, `<link rel="stylesheet" href="${DRAFT_STYLE}"></head>`)
      .replace(/<\/body\s*>/i, `<script src="${DRAFT_SCRIPT}"></script></body>`)
    await writeFile(join(dir, page.file), html)
  }
  return true
}
