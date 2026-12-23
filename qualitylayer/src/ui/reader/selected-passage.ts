import { headingSlug } from "../../core/docs/anchor.ts"
import { passageText } from "../../core/docs/passage.ts"
import type { PassageSelection } from "../agent-window/conversation/context-draft.ts"

/** Capture context from the same rendered block as the selected words. */
export function passageSection(block: Element): string | undefined {
  const stored = block.getAttribute("data-passage-section")
  if (stored) return stored
  const root = block.closest('[data-testid="doc-reader"], [data-testid="step-page"]')
  const stepPage = root?.getAttribute("data-testid") === "step-page"
  let section: string | undefined
  // A fold's summary stands for its section's heading on a step page.
  for (const heading of root?.querySelectorAll(
    "h1, h2, h3, h4, h5, h6, summary[data-passage-section]",
  ) ?? []) {
    if (stepPage && !heading.hasAttribute("data-passage-section")) continue
    if (
      block.contains(heading) ||
      heading.compareDocumentPosition(block) & Node.DOCUMENT_POSITION_FOLLOWING
    )
      section =
        heading.getAttribute("data-passage-section") ||
        heading.id ||
        headingSlug(heading.textContent ?? "")
  }
  return section
}

function capturePassage(selection: Selection, quoteLimit: number): PassageSelection | null {
  if (selection.rangeCount === 0) return null
  const range = selection.getRangeAt(0)
  const node = range.commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  const root = element?.closest('[data-testid="doc-reader"], [data-testid="step-page"]')
  const block = element?.closest("[data-block-key], .sp-comment-block")
  if (!root || !block?.contains(range.startContainer) || !block.contains(range.endContainer))
    return null
  const start = range.cloneRange()
  start.selectNodeContents(block)
  start.setEnd(range.startContainer, range.startOffset)
  const quote = passageText(selection.toString()).trim().slice(0, quoteLimit)
  if (!quote) return null
  const words = (node: Node) => {
    const copy = node.cloneNode(true) as Element | DocumentFragment
    for (const control of copy.querySelectorAll?.(
      ".inline-comment, .block-badge, .block-add, button, .sp-gutter-comment",
    ) ?? [])
      control.remove()
    return passageText(copy.textContent ?? "")
  }
  const leading = words(start.cloneContents())
  const selected = passageText(selection.toString())
  const offset = leading.length + selected.indexOf(selected.trimStart())
  const text = words(block).trimEnd()
  const section = passageSection(block)
  return {
    quote,
    before: text.slice(Math.max(0, offset - 48), offset),
    after: text.slice(offset + quote.length, offset + quote.length + 48),
    ...(section ? { section } : {}),
  }
}

/** Native context keeps the full selection; the existing draft byte budget decides whether it fits. */
export const selectedContextPassage = (selection: Selection): PassageSelection | null =>
  capturePassage(selection, Number.POSITIVE_INFINITY)
