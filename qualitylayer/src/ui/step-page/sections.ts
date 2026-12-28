// The small readers of a document's section that more than one page uses. Pure, so a test reads them
// as they are.

import { headingSlug } from "../../core/docs/anchor.ts"
import { stripHtmlComments } from "./strip-comments.ts"

/** The DOM id of a section on the page: its fold's summary, or its heading's wrapper. */
export const sectionId = (title: string, anchor?: string): string =>
  `bd-sec-${anchor ?? headingSlug(title)}`

/** A section's text without its `##` heading line and without the comments QualityLayer keeps. */
export function bodyOf(markdown: string): string {
  return stripHtmlComments(markdown.replace(/^## .*\n?/, "")).trim()
}
