import { headingSlug } from "../../core/docs/anchor.ts"
import type { DocSections } from "../api.ts"
import type { Block } from "./doc-blocks.ts"

export { rangeOfQuote } from "./doc-quote-range.ts"

/** A tap on one of these works the control, never a mark on the block's words. */
export const TAP_CONTROLS =
  'a, button, input, textarea, select, summary, label, [role="button"], [contenteditable="true"]'

/** Whether a jump link lands on this block: its heading, or the callout it shows (itself or as a row). */
export const jumpsTo = (block: Block, at: string) =>
  block.kind === "added"
    ? block.anchor === at
    : block.kind === "rows"
      ? block.rows.some((row) => row.anchors.includes(at))
      : block.kind === "html" &&
        block.heading !== undefined &&
        (block.slug ?? headingSlug(block.heading)) === at

/**
 * The headings (lower case) the Reader dims: only the agents' working sections (`detail`).
 * Undefined until the document's sections are known.
 */
export function readerDimmed(sections: DocSections | null): Set<string> | undefined {
  if (sections === null) return undefined
  return new Set(
    sections.sections.filter((s) => s.show === "detail").map((s) => s.title.toLowerCase()),
  )
}

const normalizedHeading = (heading: string) =>
  heading
    .replace(/`|\*\*/g, "")
    .trim()
    .toLowerCase()

export function detailKeysOf(
  blocks: readonly Block[],
  dimmed: ReadonlySet<string> | undefined,
): Set<string> {
  const keys = new Set<string>()
  if (dimmed === undefined || dimmed.size === 0) return keys
  let inside = false
  for (const block of blocks) {
    if (block.kind === "html" && block.level === 2 && block.heading !== undefined)
      inside = dimmed.has(normalizedHeading(block.heading))
    if (inside) keys.add(block.key)
  }
  return keys
}
