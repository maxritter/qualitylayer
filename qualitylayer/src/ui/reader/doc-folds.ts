import { headingSlug } from "../../core/docs/anchor.ts"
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
