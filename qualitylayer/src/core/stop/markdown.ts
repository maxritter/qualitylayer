// A drawn page as text. The pull request, the commit message, the Jira summary, a terminal and the
// Markdown export all take their words from the page the person approved, so there is one reader of
// it. It reads the HTML itself, without a browser: headings, paragraphs, lists, tables and code.
// Drawings have no words; the alternatives of a switch (`data-ql-view`) all come, each with its caption.

import { type BlockOptions, blocks } from "./markdown-blocks.ts"
import { type PagePart, rootOf } from "./markdown-drawings.ts"
import { withoutBareHeadings } from "./markdown-headings.ts"
import { isProof, within } from "./markdown-nodes.ts"

export { drawings, type PageSection } from "./markdown-drawings.ts"
export { pageLead } from "./markdown-lead.ts"

type PageOptions = PagePart &
  Omit<BlockOptions, "without"> & {
    /** The page's own title (its first `h1`), left out where the reader has one, as a pull request does. */
    title?: boolean
    /** What QualityLayer writes into the page about its proof; left out where only the page's own words count. */
    proof?: boolean
  }

/** A drawn page as Markdown; empty for a page without words. */
export function pageMarkdown(
  html: string,
  { title = true, proof = true, under, picture, ...asked }: PageOptions = {},
): string {
  const root = rootOf(html, asked)
  if (root === null) return ""
  const all = within(root)
  const heading = title ? undefined : all.find((each) => each.tagName === "h1")
  const text = blocks([root], {
    ...(picture ? { picture } : {}),
    ...(under ? { under } : {}),
    without: [...(heading ? [heading] : []), ...(proof ? [] : all.filter(isProof))],
  }).join("\n\n")
  return text === "" ? "" : `${text}\n`
}

/**
 * What the page itself says, without its title and its proof; empty for a page that has no more than
 * headings, as one whose words only its scripts write.
 */
export function pageStory(html: string, options: Pick<PageOptions, "under"> = {}): string {
  const text = withoutBareHeadings(pageMarkdown(html, { ...options, title: false, proof: false }))
  return text.split("\n").some((line) => line !== "" && !/^#{1,6} /.test(line)) ? text : ""
}
