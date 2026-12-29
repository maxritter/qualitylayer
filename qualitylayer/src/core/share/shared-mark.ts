// The mark a page carries that someone else shared: it goes along when the page is copied or kept.

import { withMeta } from "../artifact/format.ts"
import { spansOf, tagsOf, withoutSpans } from "../spans.ts"

const SHARED_MARK = "ql:shared"
const MARK = /\sname\s*=\s*["']?ql:shared["'\s/>]/

/** What a page holds as text: a mark in there is a sample, not the page's own word. */
const TEXTS = [
  { from: /<!--/, to: "-->" },
  { from: /<script(?=[\s>])/, to: "</script" },
  { from: /<style(?=[\s>])/, to: "</style" },
  { from: /<template(?=[\s>])/, to: "</template" },
  { from: /<textarea(?=[\s>])/, to: "</textarea" },
  { from: /<title(?=[\s>])/, to: "</title" },
]

/** An element of the page says it: words of a comment, a script or a sample do not. */
export function isMarkedAsShared(html: string): boolean {
  const page = html.toLowerCase()
  if (!page.includes(SHARED_MARK)) return false
  const own = TEXTS.reduce(
    (text, { from, to }) => withoutSpans(text, spansOf(text, from, to)),
    page,
  )
  return tagsOf(own, /<meta(?=[\s/])/).some((tag) => MARK.test(tag))
}

/** Says so in the page itself, for a page that is handed on as a file. */
export function markedAsShared(html: string): string {
  const marked = withMeta(html, SHARED_MARK, "someone else shared this page")
  if (isMarkedAsShared(marked)) return marked
  // A comment of the page took the mark: it goes where only an element can be.
  const start = /^\s*<!doctype[^>]*>/i.exec(html)?.[0] ?? ""
  return `${start}<meta name="${SHARED_MARK}" content="someone else shared this page">${html.slice(start.length)}`
}
