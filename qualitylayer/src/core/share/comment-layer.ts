// The comments that travel with a page, as any browser shows them: a small list anyone can open, and
// with our one script a number at each place. It stands in a shadow root, so neither the page's styles
// nor ours reach the other. A comment is somebody's text: it is written as text and as nothing else.

import { createHash } from "node:crypto"
import { spansOf, withoutSpans } from "../spans.ts"
import { escapeHtml } from "../stop/splice.ts"
import { COMMENT_LAYER_SCRIPT } from "./comment-layer-script.ts"
import { aboutWords } from "./stale-comments.ts"
import type { SharedComment } from "./types.ts"
import { plainWords } from "./words.ts"

const TAG = "ql-comments"
/** What a page's policy says to allow this script and no other. */
export const COMMENT_LAYER_SOURCE = `'sha256-${createHash("sha256").update(COMMENT_LAYER_SCRIPT).digest("base64")}'`
const SCRIPT = `<script data-ql>${COMMENT_LAYER_SCRIPT}</script>`

const CSS = `:host{all:initial!important;color-scheme:inherit!important;position:fixed!important;inset:0!important;z-index:2147483000!important;pointer-events:none!important;font:400 14px/1.45 system-ui,sans-serif!important;--bg:#fff;--fg:#171717;--line:#d6d6d4;--soft:#f2f2f1;--dim:#5c5c5a}
@supports (color:light-dark(#fff,#000)){:host{--bg:light-dark(#fff,#1f2227);--fg:light-dark(#171717,#f2f2f2);--line:light-dark(#d6d6d4,#4a4e55);--soft:light-dark(#f2f2f1,#2d3138);--dim:light-dark(#5c5c5a,#b0b4ba)}}
*{box-sizing:border-box}
button,summary{font:inherit;color:inherit;cursor:pointer;pointer-events:auto}
:is(button,summary):focus-visible{outline:2px solid #2076c5;outline-offset:2px}
.pin{position:absolute;left:0;top:0;display:grid;place-items:center;width:24px;height:24px;padding:0;border:2px solid #fff;border-radius:50%;background:#1b66ab;color:#fff;font-size:12px;font-weight:650;line-height:1;box-shadow:0 1px 5px rgb(0 0 0/45%)}
.pin[aria-expanded=true]{background:#0f3f6e}
.say,ol{position:absolute;overflow:auto;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);box-shadow:0 8px 28px rgb(0 0 0/28%);pointer-events:auto;overflow-wrap:anywhere;white-space:pre-line}
.say{left:0;top:0;width:260px;max-height:min(60vh,360px);padding:10px 12px}
.dim{display:block;color:var(--dim);font-size:12.5px}
details{position:absolute;right:14px;bottom:var(--up,14px)}
summary{display:inline-flex;align-items:center;gap:8px;height:38px;padding:0 15px;border:1px solid var(--line);border-radius:99px;background:var(--bg);color:var(--fg);font-weight:500;white-space:nowrap;box-shadow:0 2px 8px rgb(0 0 0/18%);list-style:none}
summary::-webkit-details-marker{display:none}
summary svg{width:16px;height:16px}
ol{right:0;bottom:48px;width:min(320px,calc(100vw - 28px));max-height:calc(100vh - var(--up,14px) - 62px);margin:0;padding:0;list-style:none}
li+li{border-top:1px solid var(--line)}
li:not(:has(button)),li>button{display:grid;grid-template-columns:24px 1fr;gap:0 10px;width:100%;padding:10px 12px;border:0;background:none;text-align:left;white-space:inherit}
li>button:hover{background:var(--soft)}
li>button:disabled{color:inherit;cursor:default;background:none}
li>button:focus-visible{outline-offset:-2px}
i{display:grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--soft);color:var(--dim);font:650 12px/1 system-ui,sans-serif}
[data-found] i{background:#1b66ab;color:#fff}
[hidden]{display:none!important}
@media print{:host{display:none!important}}`

const ICON =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>'

/** `on`: the page's place in a document that holds several; `title`: the page, for a list beside them. */
type Numbered = { comment: SharedComment; number: number; on?: string; title?: string }

/** Where a comment stands, in words: its section and the words it is about. */
function placeWords({ comment, title }: Numbered): string {
  const about = aboutWords(comment)
  return [title, comment.section, about ? `“${about.slice(0, 160)}”` : ""]
    .filter(Boolean)
    .join(" · ")
}

/** What the script looks for. */
function placeData({ comment, on }: Numbered): string {
  const { section, spot } = comment
  const quote = aboutWords(comment)
  const { id, testId, text, selector, tag } = spot?.target ?? spot?.targets?.[0] ?? {}
  return JSON.stringify({ on, id, testId, text, selector, tag, quote, section })
}

function itemOf(note: Numbered, more = ""): string {
  const place = placeWords(note)
  const dim = place ? `<span class="dim">${escapeHtml(plainWords(place, 400))}</span>` : ""
  const said = escapeHtml(plainWords(note.comment.remark, note.comment.remark.length))
  return `<li${more}><i>${note.number}</i><span>${dim}${said}</span></li>`
}

const shadowed = (content: string) =>
  `<${TAG}><template shadowrootmode="open"><style>${CSS}</style>${content}</template></${TAG}>`

const listOf = (items: string[]) =>
  `<details><summary>${ICON}${items.length} comment${items.length === 1 ? "" : "s"}</summary><ol>${items.join("")}</ol></details>`

/** The list, and the script that puts a number at each place. */
function pinned(notes: Numbered[]): string {
  const items = notes.map((note) => itemOf(note, ` data-place="${escapeHtml(placeData(note))}"`))
  return `${shadowed(`${listOf(items)}<div class="say" id="say" hidden></div>`)}${SCRIPT}`
}

export type CommentLayer = {
  /** For one document that holds every page, where no script but ours runs. */
  pins: string
  /** For pages with scripts of their own: it stands outside their frames, where they cannot read it. */
  list: string
}

/** Nobody commented, but what is packed with the page holds words its scripts may not read either. */
export const ONLY_APART: CommentLayer = { pins: "", list: "" }

/**
 * The comments on these pages, by file name; null without any. One whose page is not among them is
 * looked for on every page.
 */
export function commentLayer(
  comments: readonly SharedComment[],
  pages: readonly { file?: string; title: string }[],
): CommentLayer | null {
  if (comments.length === 0) return null
  const notes = comments.map((comment, at) => ({ comment, number: at + 1 }))
  const pageOf = ({ page }: SharedComment) =>
    page === undefined ? -1 : pages.findIndex(({ file }) => file === page)
  const several = pages.length > 1
  const placed = notes.map((note) => {
    const at = pageOf(note.comment)
    if (!several || at < 0) return note
    return { ...note, on: `.export-page-${at}`, title: pages[at]?.title ?? "" }
  })
  return { pins: pinned(placed), list: shadowed(listOf(placed.map((note) => itemOf(note)))) }
}

const LAYER = new RegExp(`<${TAG}>`)

/** The page as it was before the layer: QualityLayer shows the comments that came by itself. */
export function withoutCommentLayer(html: string): string {
  if (!html.includes(`<${TAG}>`)) return html
  return withoutSpans(html, spansOf(html, LAYER, `</${TAG}>`))
    .replaceAll(SCRIPT, "")
    .replace(`script-src ${COMMENT_LAYER_SOURCE}`, "script-src 'none'")
}
