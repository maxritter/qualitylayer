import { SET_PAGE_THEME } from "../../core/artifact/page-theme.ts"
import { withCsp } from "../reader/ArtifactFrame.tsx"
import { PAGE_LINE } from "../sandbox-line.ts"
import { PAGE_WATCH } from "./page-watch.ts"

/**
 * Runs before the page's own scripts and markup: focus, scrollIntoView and autofocus do nothing.
 * The frame runs authored scripts, so the host's `inert` cannot stop them; a focused element in a
 * frame scrolls every ancestor to show it.
 */
export const STILL_GUARD = `<script data-ql>(() => {
  const none = function () {};
  for (const proto of [HTMLElement.prototype, window.SVGElement && SVGElement.prototype, window.MathMLElement && MathMLElement.prototype]) if (proto) proto.focus = none;
  Element.prototype.scrollIntoView = none;
  if (Element.prototype.scrollIntoViewIfNeeded) Element.prototype.scrollIntoViewIfNeeded = none;
  if (window.HTMLDialogElement) HTMLDialogElement.prototype.showModal = function () { this.setAttribute("open", ""); };
  const strip = (node) => {
    if (node.nodeType !== 1) return;
    if (node.hasAttribute("autofocus")) node.removeAttribute("autofocus");
    for (const el of node.querySelectorAll("[autofocus]")) el.removeAttribute("autofocus");
  };
  new MutationObserver((records) => { for (const r of records) for (const n of r.addedNodes) strip(n); }).observe(document, { childList: true, subtree: true });
})();</script>`

// Change media queries in the live document; changing srcdoc would discard authored state.
// Keep each original query so a second theme choice can reverse the first one.
const MEDIA_THEME = `<script data-ql>(() => {
  const originals = new WeakMap();
  const query = (owner, text, theme) => {
    if (!originals.has(owner)) {
      if (!/\\(prefers-color-scheme:\\s*(dark|light)\\)/i.test(text)) return text;
      originals.set(owner, text);
    }
    return originals.get(owner).replace(/\\(prefers-color-scheme:\\s*(dark|light)\\)/gi,
      (_, value) => value.toLowerCase() === theme ? "(min-width: 0px)" : "(max-width: 0px)");
  };
  const rules = (list, theme) => {
    for (const rule of list) {
      if (rule.media) rule.media.mediaText = query(rule.media, rule.media.mediaText, theme);
      if (rule.cssRules) rules(rule.cssRules, theme);
    }
  };
  addEventListener("ql:artifact-mode", (event) => {
    const theme = event.detail && event.detail.theme;
    if (theme !== "light" && theme !== "dark") return;
    for (const sheet of document.styleSheets) rules(sheet.cssRules, theme);
    for (const node of document.querySelectorAll("[media]"))
      node.setAttribute("media", query(node, node.getAttribute("media"), theme));
  });
})();</script>`

/** At the start of the head; a page without one keeps its doctype first. */
export function injectHead(html: string, snippet: string): string {
  const place = /<head\b[^>]*>/i.exec(html) ?? /^\s*<!doctype[^>]*>/i.exec(html)
  const at = place === null ? 0 : place.index + place[0].length
  return html.slice(0, at) + snippet + html.slice(at)
}

export function buildFrameSource(
  html: string,
  query: string | undefined,
  still: boolean,
  choice: "light" | "dark" | undefined,
): string {
  const seed =
    PAGE_LINE +
    PAGE_WATCH +
    (still ? STILL_GUARD : "") +
    (query === undefined
      ? ""
      : `<script data-ql>window.QL_PREVIEW_QUERY=${JSON.stringify(query).replaceAll("<", "\\u003c")};</script>`)
  const page = injectHead(html, seed)
  if (!choice) return withCsp(`${page}${MEDIA_THEME}`)
  const start = `<script data-ql>${SET_PAGE_THEME}(${JSON.stringify(choice)});</script>`
  const themed = injectHead(page, start)
  return withCsp(
    `${themed}${MEDIA_THEME}<script data-ql>dispatchEvent(new CustomEvent("ql:artifact-mode",{detail:{theme:${JSON.stringify(choice)}}}));</script>`,
  )
}
