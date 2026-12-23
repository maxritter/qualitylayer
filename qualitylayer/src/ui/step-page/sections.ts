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

/** A paragraph's sentences; a full stop inside a code span never ends one. */
export function sentencesOf(text: string): string[] {
  const spans: string[] = []
  // Code spans stand behind private-use marks while the text is split, so a digit in the words stays.
  const masked = text.replace(/`[^`\n]+`/g, (span) => `\uE000${spans.push(span) - 1}\uE001`)
  return masked
    .replace(/\s+/g, " ")
    .trim()
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.replace(/\uE000(\d+)\uE001/g, (_, n: string) => spans[Number(n)] ?? ""))
    .filter((s) => s !== "")
}
