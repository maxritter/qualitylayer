// The tags in a heading's parentheses: `Risks (block: ql/plan/threat-matrix, only if needed)`.
import type { OutlineSection } from "./outline-section.ts"
import { ALL_PARTS, type PageSurface, partsOf } from "./page-parts.ts"

const wordOf = (tag: string) => (tag.split(":")[0] ?? "").trim().toLowerCase()
/** `done-means`, as factory.yaml's `sections` names it, is `done means` too. */
const partIdOf = (tag: string) => tag.toLowerCase().replace(/[-_]+/g, " ")
const legacy = new Set([
  "text",
  "note",
  "warning",
  "tabs",
  "bullets",
  "steps",
  "checklist",
  "columns",
  "cards",
  "options",
  "timeline",
  "numbers",
  "facts",
  "table",
  "diagram",
  "pictures",
  "artifact",
  "compare",
  "snippet",
  "diff",
  "files",
  "folded",
  "half",
  "wide",
  "compact",
])
export const ignored = (tag: string) => legacy.has(wordOf(tag)) || /^icon:/i.test(tag)
const CONDITION = /^(?:only when|if|when|unless|optional|needed)\b/i
const OPTION = /^(?:folded|half|icon:.*|block:.*|leave out|only if\b.*)$/i

/** Whether a comma after this tag may be part of it: between names, or in the words of a condition. */
function goesOn(tag: string, piece: string): boolean {
  if (OPTION.test(piece) || /^only if needed$/i.test(tag)) return false
  if (/^only if\b/i.test(tag)) return !ignored(piece) && !ALL_PARTS.has(piece.toLowerCase())
  return tag.includes(":") && !/^(?:icon|block):/i.test(tag)
}

/** `table: Risk, What we do, only if needed`: a comma ends a tag unless the tag goes on after it. */
export function tagsIn(inner: string): string[] {
  const tags: string[] = []
  for (const piece of inner.split(",").map((each) => each.trim())) {
    const last = tags.at(-1)
    if (last !== undefined && goesOn(last, piece)) tags[tags.length - 1] = `${last}, ${piece}`
    else if (piece !== "") tags.push(piece)
  }
  return tags
}

/** Whether the parentheses hold tags, or belong to the title as in `Costs (EUR)`. */
const holdsTags = (tags: readonly string[]) =>
  tags.some((tag) => {
    const word = wordOf(tag)
    return ignored(tag) || ALL_PARTS.has(partIdOf(word)) || OPTION.test(tag) || CONDITION.test(tag)
  })

function unknownTag(tag: string, surface: PageSurface): string {
  if (CONDITION.test(tag)) {
    const when = /^(?:only when|if|when)\s+(\S.*)$/i.exec(tag)?.[1] ?? "needed"
    return `Write "only if ${when}" in place of "${tag}".`
  }
  if (ALL_PARTS.has(partIdOf(wordOf(tag))))
    return `"${tag}" is not on this page. It has ${partsOf(surface)
      .map((part) => part.id)
      .join(", ")}.`
  return `Unknown tag "${tag}". Use "only if", "leave out" or "block:".`
}

/** Reads one tag into the section; returns what is wrong with it, or null. */
export function applyTag(
  section: OutlineSection,
  tag: string,
  surface: PageSurface,
): string | null {
  const lower = tag.toLowerCase()
  if (/^only if\b/.test(lower)) {
    section.onlyIf = tag.slice("only if".length).trim()
    if (section.onlyIf === "") return `Say when: "only if needed", "only if the UI changes".`
  } else if (lower === "leave out") section.leaveOut = true
  else if (partsOf(surface).some((part) => part.id === partIdOf(tag))) section.part = partIdOf(tag)
  else if (lower.startsWith("block:")) {
    if (section.block !== null) return "Choose one building block for this section."
    section.block = tag.slice("block:".length).trim()
    if (section.block === "") return `Name the building block: "block: ql/plan/threat-matrix".`
  } else if (!ignored(tag)) return unknownTag(tag, surface)
  return null
}

/** The parentheses a heading ends with, and the words before them. */
function tailOf(text: string): { head: string; inner: string } | null {
  if (!text.endsWith(")")) return null
  let depth = 0
  for (let at = text.length - 1; at > 0; at -= 1) {
    if (text[at] === ")") depth += 1
    else if (text[at] === "(") depth -= 1
    if (depth === 0) return { head: text.slice(0, at).trimEnd(), inner: text.slice(at + 1, -1) }
  }
  return null
}

function slipOf(inner: string): string | null {
  if (/^block\s+\S+\//i.test(inner)) return `Use "block: ${inner.slice(6).trim()}".`
  return null
}

/** `Risks (table, only if needed)`: the title, the tags in its parentheses, and a slip in them. */
export function headingOf(text: string): { title: string; tags: string[]; slip: string | null } {
  const tags: string[] = []
  let title = text
  let tail = tailOf(title)
  while (tail !== null && tail.head !== "" && holdsTags(tagsIn(tail.inner))) {
    tags.unshift(...tagsIn(tail.inner))
    title = tail.head
    tail = tailOf(title)
  }
  return { title, tags, slip: tail === null ? null : slipOf(tail.inner) }
}
