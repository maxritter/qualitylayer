// Where a question's `about` points on the drawn page, so its card can scroll there. The answers
// live in *Decided with you*; the page carries no marker for them. The documents are drawn by their
// own readers, so the place is found by one pass over the headings, paragraphs, list items and rows.

import type { QuestionAbout } from "../core/task/question.ts"

/** A heading's count: ASCII digits at the actual end, with their preceding whitespace. */
export function withoutTrailingDigits(text: string): string {
  let end = text.length
  while (end > 0) {
    const code = text.charCodeAt(end - 1)
    if (code < 48 || code > 57) break
    end--
  }
  if (end === text.length) return text
  while (end > 0 && /\s/u.test(text.charAt(end - 1))) end--
  return text.slice(0, end)
}

const norm = (text: string): string =>
  text.replace(/\*\*/g, "").replace(/\s+/g, " ").trim().toLowerCase()

/** The element's own text. */
function textOf(el: Element): string {
  let text = ""
  for (const node of el.childNodes) {
    if (node.nodeType === 3) text += node.textContent ?? ""
    else if (node instanceof Element) text += textOf(node)
    text += node instanceof Element && /^(P|LI|TD|TH|DIV|TR)$/.test(node.tagName) ? " " : ""
  }
  return text
}

/** A heading of the document, a section of the page (`.q-h`), or an item's kind line ("Done means · 8"). */
const isHeading = (el: Element): boolean =>
  /^H[1-4]$/.test(el.tagName) || el.classList.contains("q-h") || el.classList.contains("kind")

/** The headings, blocks and rows of the drawn page, in reading order. */
function candidates(root: Element): Element[] {
  return [
    ...root.querySelectorAll(
      "h1, h2, h3, h4, .q-h, .q-item .kind, p, li, tr, .q-row, .q-point, [data-item-id]",
    ),
  ].filter(
    // The question card is not part of the document.
    (el) => el.closest('[data-testid="focus-card"]') === null,
  )
}

/**
 * A heading as a key: its words, without what some headings carry after them (the count of
 * "Decided with you 6", the "· 8" of an item's kind line).
 */
const headingKey = (text: string): string =>
  withoutTrailingDigits((norm(text).split("·")[0] ?? "").trimEnd())

/** Where in a block a marker reads best: its text, when the block keeps it apart (a point, a row). */
const textPart = (el: Element): Element =>
  el.tagName === "TR"
    ? (el.querySelector("td:last-child") ?? el)
    : (el.querySelector(":scope > .t") ?? el)

/**
 * The headings each element is under: its section and, inside one, its sub-section (a heading's
 * own text counts as the one it starts).
 */
function sections(list: Element[]): Map<Element, string[]> {
  const of = new Map<Element, string[]>()
  let section = ""
  let sub = ""
  for (const el of list) {
    if (/^H[34]$/.test(el.tagName)) sub = headingKey(textOf(el))
    else if (isHeading(el)) {
      section = headingKey(textOf(el))
      sub = ""
    }
    of.set(el, sub !== "" ? [section, sub] : [section])
  }
  return of
}

const under = (section: Map<Element, string[]>, el: Element, key: string): boolean =>
  section.get(el)?.includes(key) ?? false

/** Where a question's `about` points on the page: the block holding the asked words, else the heading. */
function placeOf(
  list: Element[],
  section: Map<Element, string[]>,
  about: QuestionAbout,
): Element | null {
  if (about.item !== undefined) {
    const row = list.find((el) => el instanceof HTMLElement && el.dataset.itemId === about.item)
    if (row !== undefined) return row.querySelector(".what, .t") ?? row
  }
  if (about.section === undefined) return null
  const wanted = headingKey(about.section)
  const inside = list.filter((el) => under(section, el, wanted))
  const heading = inside.find((el) => isHeading(el) && headingKey(textOf(el)) === wanted) ?? null
  const quote = about.quote !== undefined ? norm(about.quote) : ""
  if (quote === "") return heading
  const holding = inside.filter((el) => !isHeading(el) && norm(textOf(el)).includes(quote))
  // The innermost block that holds the words: a list item rather than the list's row around it.
  const block = holding.find((el) => !holding.some((other) => other !== el && el.contains(other)))
  return block !== undefined ? textPart(block) : heading
}

/** The element a question's `about` points at on the page, to scroll to; null when it is not drawn. */
export function findPlace(root: Element, about: QuestionAbout): Element | null {
  const list = candidates(root)
  return placeOf(list, sections(list), about)
}
