// The document a person reads at a stop without a drawn page: the step's file, without what stands
// around it already (the answers, the review, the points with their proof) and in the words a person
// reads. Pure: the Markdown in, the Markdown out.

import { withoutNotes } from "../../../core/spans.ts"
import { stripFrontmatter } from "../../reader/doc-markdown.ts"
import { sectionWords } from "../../section-words.ts"

/** The sections of a document the lines above it hold already. */
export const IN_LINES: readonly string[] = ["Decided with you", "Reviews"]

const FENCE = /^\s{0,3}(`{3,}|~{3,})/

export type DocumentPart = { title: string | null; markdown: string }

/** The document cut at its `##` headings; a heading inside a code fence cuts nothing. */
export function partsOf(markdown: string): DocumentPart[] {
  const parts: { title: string | null; lines: string[] }[] = [{ title: null, lines: [] }]
  let fence: string | null = null
  for (const line of stripFrontmatter(markdown).split(/\r?\n/)) {
    const mark = FENCE.exec(line)?.[1]
    if (mark !== undefined) fence = fence === null ? mark : mark.startsWith(fence) ? null : fence
    const title = fence === null ? /^##\s+(\S.*)$/.exec(line)?.[1]?.trim() : undefined
    if (title !== undefined) parts.push({ title, lines: [line] })
    else parts.at(-1)?.lines.push(line)
  }
  return parts.map(({ title, lines }) => ({ title, markdown: lines.join("\n") }))
}

/** The task's header names it already, and a component's data is drawn as the component. */
const withoutRepeats = (markdown: string) =>
  markdown.replace(/^#\s[^\n]*\n?/m, "").replace(/^```ql-data\b[\s\S]*?^```[^\S\n]*$/gm, "")

const PROOF_TITLE = "Done means"

/** What QualityLayer writes where there is nothing to say. */
const NOTHING = /^(?:No decision yet\.|\*\*Trust boundary:\*\* none)[^\S\n]*\n?/gm

/** Without what says nothing, and with a word a person uses for the one the agents go by. */
const inPlainWords = (markdown: string): string =>
  markdown.replace(NOTHING, "").replace(/^\*\*Trust boundary:\*\*/gm, "**Security:**")

/** Whether a part says anything; an artifact or a diagram is said too. */
const says = (markdown: string): boolean =>
  /<!--\s*ql:artifact\b/.test(markdown) ||
  withoutNotes(markdown.replace(/^##[^\n]*\n?/, "")).trim() !== ""

/** A step's file as it is read whole: without sections that hold nothing. */
export const withoutEmpty = (markdown: string): string =>
  partsOf(inPlainWords(markdown))
    .filter(({ title, markdown: text }) => title === null || says(text))
    .map(({ markdown: text }) => text)
    .join("\n")

export type PlainDocument = {
  /** What stands before and after the points with their proof; one text when they are not cut out. */
  before: string
  after: string
}

export function plainDocument(
  markdown: string,
  {
    leaveOut,
    proof,
    proofHeading,
  }: {
    /** Sections the lines above the document hold. */
    leaveOut: readonly string[]
    /** QualityLayer draws the points itself: the section makes room for them. */
    proof: boolean
    /** What the section is called for a person. */
    proofHeading: string
  },
): PlainDocument {
  const parts = partsOf(inPlainWords(withoutRepeats(markdown))).filter(
    ({ title, markdown: text }) =>
      title === null || (!leaveOut.includes(title) && (title === PROOF_TITLE || says(text))),
  )
  const at = parts.findIndex(({ title }) => title === PROOF_TITLE)
  const text = (from: DocumentPart[]) =>
    from
      .map((part) =>
        part.title === PROOF_TITLE
          ? part.markdown.replace(/^##[^\n]*/, `## ${proofHeading}`)
          : part.title === null
            ? part.markdown
            : part.markdown.replace(/^##[^\n]*/, `## ${sectionWords(part.title)}`),
      )
      .join("\n")
      .trim()
  if (!proof || at < 0) return { before: text(parts), after: "" }
  return { before: text(parts.slice(0, at)), after: text(parts.slice(at + 1)) }
}
