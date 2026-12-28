// An artifact whose scripts draw it or answer clicks leaves the App as it is: the page itself, with the
// App's own no-network policy. One page is the file; several stand behind a row of page tabs, each in a
// frame of its own as in the App, so their styles and scripts never meet.

import { STORAGE_TAG } from "../core/artifact/pack-assets.ts"
import { SET_PAGE_THEME } from "../core/artifact/page-theme.ts"
import {
  beforeBodyEnd,
  injectInteractiveThemeToggle,
  takesThemeSwitch,
  withInteractiveThemeToggle,
} from "../core/export/theme-toggle.ts"
import type { ExportPage } from "../core/export/types.ts"
import { ARTIFACT_PAGE_CSP, withoutBridge, withPolicy } from "./artifact-bridge.ts"
import { escapeHtml } from "./export-files-validate.ts"
import { selectStateScript } from "./render-scripts.ts"

/** The page as written: without the App's bridge and its stand-in for storage. */
const ownHtml = (page: ExportPage) => withoutBridge(page.html).replace(STORAGE_TAG, () => "")

/** Whether a design page runs scripts of its own. */
export const runsScripts = (page: ExportPage): boolean =>
  page.kind !== "document" && /<script[\s>]/i.test(ownHtml(page))

const asScript = (code: string) => `<script>${code.replaceAll("</script", "<\\/script")}</script>`

/** Whether a page leaves as a whole. A selected part leaves alone, without the rest of its page, unless
 * the page has no other part to leave out. */
export function leavesWhole(page: ExportPage): boolean {
  if (!page.section) return true
  const html = ownHtml(page)
  return (html.match(/\sdata-screen-label\s*=/gi) ?? []).length === 1 && !declaresStates(html)
}

const declaresStates = (html: string) => /\sdata-ql-state\s*=/i.test(html)

/** What the App does around a page that declares states: show one of them. */
const openingScript = (page: ExportPage, html: string): string =>
  declaresStates(html)
    ? asScript(`addEventListener("load",()=>{${selectStateScript(page.state)}})`)
    : ""

/** The page as its file holds it, ready to open anywhere without the App. */
function standalone(page: ExportPage): string {
  const html = ownHtml(page)
  const opening = openingScript(page, html)
  return opening ? beforeBodyEnd(html, opening) : html
}

/** The page for a frame, which has no storage of its own: the stand-in returns, after the doctype. */
function framed(page: ExportPage): string {
  const html = beforeBodyEnd(standalone(page), asScript(FRAME))
  const doctype = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ""
  return withPolicy(`${doctype}${STORAGE_TAG}${html.slice(doctype.length)}`)
}

// Inside a frame: follow the file's light or dark, scroll to the page's own sections (a frame resolves
// `#part` against the file around it), and hand links to a sister page, with their section, to the tabs. A web address opens beside the file.
const FRAME = `(()=>{const go=id=>{if(!id){scrollTo(0,0);return}const el=document.getElementById(id);if(!el)return;el.scrollIntoView();if(el.focus)el.focus({preventScroll:true})};addEventListener("message",e=>{if(e.source!==parent||!e.data)return;if(typeof e.data.qlSection==="string")go(e.data.qlSection);const t=e.data.qlTheme;if(t!=="light"&&t!=="dark")return;${SET_PAGE_THEME}(t);dispatchEvent(new CustomEvent("ql:artifact-mode",{detail:{theme:t}}))});addEventListener("click",e=>{if(e.defaultPrevented||e.button>0||e.metaKey||e.ctrlKey||e.shiftKey||e.altKey)return;const a=e.target instanceof Element&&e.target.closest("a[href]");if(!a)return;const href=a.getAttribute("href");let id;try{id=decodeURIComponent(href.split("#")[1]||"")}catch{return}if(href.startsWith("#")){e.preventDefault();go(id);return}if(/^https?:/i.test(href)){a.target="_blank";a.rel="noopener";return}const m=/^(?:\\.\\/)?([\\w.-]+\\.html?)(?:#.*)?$/i.exec(href);if(!m)return;e.preventDefault();parent.postMessage({qlPage:m[1],qlSection:id},"*")})})()`

const TABS = `(()=>{const tabs=[...document.querySelectorAll("[role=tab]")],frames=[...document.querySelectorAll("iframe")];const show=(i,focus)=>{tabs.forEach((t,n)=>{t.setAttribute("aria-selected",String(n===i));t.tabIndex=n===i?0:-1;frames[n].hidden=n!==i});if(focus)tabs[i]?.focus()};const theme=t=>frames.forEach(f=>{if(t&&f.hasAttribute("data-switched"))f.contentWindow?.postMessage({qlTheme:t},"*")});const now=()=>document.documentElement.dataset.theme;tabs.forEach((t,i)=>{t.addEventListener("click",()=>show(i));t.addEventListener("keydown",e=>{const to=e.key==="ArrowRight"?i+1:e.key==="ArrowLeft"?i-1:null;if(to===null)return;e.preventDefault();show((to+tabs.length)%tabs.length,true)})});frames.forEach(f=>f.addEventListener("load",()=>theme(now())));addEventListener("ql:artifact-mode",e=>theme(e.detail.theme));addEventListener("message",e=>{const file=e.data&&e.data.qlPage;if(typeof file!=="string"||!frames.some(f=>f.contentWindow===e.source))return;const i=frames.findIndex(f=>f.dataset.file===file);if(i<0)return;show(i,true);if(e.data.qlSection)frames[i].contentWindow.postMessage({qlSection:String(e.data.qlSection)},"*")})})()`

// A page behind another tab keeps its size, so what it measures when it loads is right.
const TABS_CSS = `*{box-sizing:border-box}html,body{height:100%;margin:0}body{display:flex;flex-direction:column;font:14px/1.4 system-ui,sans-serif;background:#fff;color:#171717}.pages{display:flex;flex:none;gap:2px;overflow-x:auto;padding:6px 10px;border-bottom:1px solid #e0e0e0}.pages button{flex:none;padding:7px 12px;border:0;border-radius:7px;background:none;color:#555;font:inherit;cursor:pointer}.pages button:hover{background:#f2f2f2}.pages button[aria-selected=true]{background:#ebebeb;color:#171717;font-weight:600}.pages button:focus-visible{outline:2px solid #2076c5;outline-offset:-2px}.frames{position:relative;flex:1}iframe{position:absolute;inset:0;width:100%;height:100%;border:0}iframe[hidden]{display:block;visibility:hidden}[data-theme=dark] body{background:#0a0a0a;color:#ededed}[data-theme=dark] .pages{border-color:#2e2e2e}[data-theme=dark] .pages button{color:#a1a1a1}[data-theme=dark] .pages button:hover{background:#1a1a1a}[data-theme=dark] .pages button[aria-selected=true]{background:#262626;color:#ededed}`

/** The list of comments and the file's light and dark switch share a corner. */
const ABOVE_SWITCH = "<style>ql-comments{--up:66px}</style>"

const srcdoc = (html: string) => html.replaceAll("&", "&amp;").replaceAll('"', "&quot;")

/**
 * The exported file for pages that run scripts, alone or among others. `apart` is what their scripts
 * may not read: with it a single page gets a frame too, as the App shows it, and it stands outside.
 */
export function liveDocument(title: string, pages: readonly ExportPage[], apart?: string): string {
  const [only] = pages
  if (only && pages.length === 1 && apart === undefined)
    return withPolicy(injectInteractiveThemeToggle(standalone(only)))
  const several = pages.length > 1
  const tabs = pages
    .map(
      (page, i) =>
        `<button type="button" role="tab" id="tab-${i}" aria-controls="page-${i}" aria-selected="${i === 0}"${i === 0 ? "" : ' tabindex="-1"'}>${escapeHtml(page.title)}</button>`,
    )
    .join("")
  const frames = pages
    .map(
      (page, i) =>
        `<iframe id="page-${i}"${several ? ` role="tabpanel" aria-labelledby="tab-${i}"` : ""} title="${escapeHtml(page.title)}" sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"${takesThemeSwitch(ownHtml(page)) ? " data-switched" : ""}${page.file ? ` data-file="${escapeHtml(page.file)}"` : ""}${i === 0 ? "" : " hidden"} srcdoc="${srcdoc(framed(page))}"></iframe>`,
    )
    .join("")
  const switched = pages.some((page) => takesThemeSwitch(ownHtml(page)))
  const shell = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta http-equiv="Content-Security-Policy" content="${ARTIFACT_PAGE_CSP}"><title>${escapeHtml(title)}</title><style>${TABS_CSS}</style></head><body>${several ? `<div class="pages" role="tablist" aria-label="Pages">${tabs}</div>` : ""}<div class="frames">${frames}</div>${switched ? ABOVE_SWITCH : ""}${apart ?? ""}${asScript(TABS)}</body></html>`
  return switched ? withInteractiveThemeToggle(shell) : shell
}
