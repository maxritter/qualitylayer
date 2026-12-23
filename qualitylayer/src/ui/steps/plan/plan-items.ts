import { marked, type Token, type Tokens } from "marked"
import { parseArtifactReference } from "../../../core/artifact/reference.ts"
import { artifactName } from "./plan-scan-core.ts"

/** A line that opens a label paragraph (`**Size:** …`, or the same as a bullet). */
const LABEL_LINE = /^(?:[-*+]\s+)?\*\*[^*\n]+:\*\*/

const bodyTokens = (markdown: string): Token[] =>
  marked.lexer(markdown.replace(/^## .*\n?/, "")).filter((token) => token.type !== "space")

const plainText = (text: string): string =>
  text
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/[`*_]/g, "")
    .replace(/\s+/g, " ")
    .trim()

export type SectionItem = {
  title: string | null
  fence?: Tokens.Code
  artifact?: string
  caption: string
}

/** Whether the paragraph is the item's: its caption, or the still and the name an artifact brings. */
function applyParagraphToItem(token: Tokens.Paragraph, last: SectionItem): boolean {
  const raw = token.raw.trim()
  if (artifactName(raw) !== undefined) return true
  if (/^!\[[^\]]*\]\([^)]*\)$/.test(raw)) return last.artifact !== undefined
  const text = plainText(token.text)
  if (last.caption !== "" || LABEL_LINE.test(raw) || /^\*\*Lens/i.test(text)) return false
  last.caption = text
  return true
}

/** A fence as an item: an `artifact` fence naming a reference, else the code block itself. */
function fenceItem(code: Tokens.Code, title: string | null): SectionItem {
  const lang = code.lang?.trim().split(/\s+/)[0]?.toLowerCase()
  const ref = lang === "artifact" ? code.text.trim().split(/\r?\n/)[0]?.trim() : undefined
  return ref !== undefined && ref !== "" && parseArtifactReference(ref) !== null
    ? { title, artifact: ref, caption: "" }
    : { title, fence: code, caption: "" }
}

/** A `<!-- ql:artifact name -->` marker as an item; null for any other HTML. */
function markerItem(raw: string, title: string | null): SectionItem | null {
  const marker = /<!--\s*ql:artifact\s+(\S+)\s*-->/.exec(raw)
  return marker?.[1] !== undefined ? { title, artifact: marker[1], caption: "" } : null
}

/** The item a token opens, if it opens one. */
function itemOf(token: Token, title: string | null): SectionItem | null {
  if (token.type === "code") return fenceItem(token as Tokens.Code, title)
  if (token.type === "html") return markerItem(token.raw, title)
  return null
}

/** The items a section shows, made of its `###` titles, fences, `ql:artifact` markers and captions. */
export function itemsOf(markdown: string): SectionItem[] {
  const items: SectionItem[] = []
  let heading: string | null = null
  let last: SectionItem | null = null
  for (const token of bodyTokens(markdown)) {
    const item = itemOf(token, heading)
    if (item !== null) {
      items.push(item)
      last = item
      heading = null
    } else if (token.type === "heading") {
      heading = plainText((token as Tokens.Heading).text)
      last = null
    } else if (token.type === "paragraph" && last !== null)
      applyParagraphToItem(token as Tokens.Paragraph, last)
  }
  return items
}
