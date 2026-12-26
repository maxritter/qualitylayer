// The opening words of a drawn page: what it says first, told alone.

import { lineOf } from "./markdown-inline.ts"
import {
  bodyOf,
  type Element,
  isBlock,
  isElement,
  isProof,
  isRead,
  viewOf,
  within,
} from "./markdown-nodes.ts"

/** A paragraph, or a plain container a page uses as one. */
const isParagraph = (element: Element): boolean =>
  element.tagName === "p" ||
  (/^(?:div|section|header|main|article)$/.test(element.tagName) &&
    !element.childNodes.some(isBlock))

/** The page's own prose: one side of a comparison, told alone, would pass for what the change does. */
const isProse = (element: Element): boolean =>
  isRead(element) && !isProof(element) && viewOf(element) === undefined

const compares = (element: Element): boolean =>
  within(element).some((each) => viewOf(each) !== undefined)

function firstParagraphs(body: Element): string[] {
  const found: string[] = []
  const visit = (parent: Element) => {
    for (const node of parent.childNodes) {
      if (!isElement(node) || !isProse(node)) continue
      if (isParagraph(node) && !compares(node)) found.push(lineOf(node.childNodes, "plain"))
      else visit(node)
    }
  }
  visit(body)
  return found.filter((text) => text !== "")
}

/**
 * What the page says first: its opening paragraph, in plain words. A short line above the title (a date,
 * the task's name) is not it.
 */
export function pageLead(html: string): string {
  const body = bodyOf(html)
  if (body === null) return ""
  const paragraphs = firstParagraphs(body)
  return paragraphs.find((text) => text.length >= 40) ?? paragraphs[0] ?? ""
}
