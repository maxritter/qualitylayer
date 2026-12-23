// The mark each page format wears, and how a section's Markdown is read for it: every format takes
// the content that fits and leaves the rest as written, so nothing an agent writes is dropped.

import {
  AlignLeftIcon,
  BlocksIcon,
  CircleDotIcon,
  CodeXmlIcon,
  Columns2Icon,
  FileDiffIcon,
  FilesIcon,
  HashIcon,
  ImagesIcon,
  LayoutGridIcon,
  ListIcon,
  ListOrderedIcon,
  ListTodoIcon,
  type LucideIcon,
  MilestoneIcon,
  PanelTopIcon,
  ShapesIcon,
  SplitSquareHorizontalIcon,
  StickyNoteIcon,
  Table2Icon,
  TablePropertiesIcon,
  TriangleAlertIcon,
  WorkflowIcon,
} from "lucide-react"
import { marked, type Token, type Tokens } from "marked"
import type { PageFormat } from "../../../core/factory/page-formats.ts"
import type { OutlineSection } from "../../../core/factory/page-outline.ts"
import { resolvePrimitiveIcon } from "../../components-protocol/primitives/icons.tsx"
import { bodyOf, takeawaysOf } from "../sections.ts"
import { standardIcon } from "../step-page-segments.ts"

const FORMAT_ICON: Record<PageFormat, LucideIcon> = {
  text: AlignLeftIcon,
  note: StickyNoteIcon,
  warning: TriangleAlertIcon,
  tabs: PanelTopIcon,
  bullets: ListIcon,
  steps: ListOrderedIcon,
  checklist: ListTodoIcon,
  columns: Columns2Icon,
  cards: LayoutGridIcon,
  options: CircleDotIcon,
  timeline: MilestoneIcon,
  numbers: HashIcon,
  facts: TablePropertiesIcon,
  table: Table2Icon,
  diagram: WorkflowIcon,
  artifact: ShapesIcon,
  pictures: ImagesIcon,
  compare: SplitSquareHorizontalIcon,
  snippet: CodeXmlIcon,
  diff: FileDiffIcon,
  files: FilesIcon,
}

/** The author's own mark, else a building block's, a Standard heading's, the format's. */
export const sectionIcon = ({
  icon,
  title,
  block,
  format,
  formatWritten,
}: Pick<OutlineSection, "icon" | "title" | "block" | "format" | "formatWritten">): LucideIcon =>
  resolvePrimitiveIcon(icon ?? undefined) ??
  (block !== null
    ? BlocksIcon
    : ((formatWritten ? undefined : standardIcon(title)) ?? FORMAT_ICON[format]))

export type ListColumn = { name: string; items: string[] }
export type Fact = { label: string; text: string }
/** What the format draws, and the Markdown it leaves for the document's own drawing. */
export type Fitted<T> = { items: T[]; rest: string }

/** A line break with the space around it. */
const BREAK = /(?<!\s)[^\S\n]*\n\s*/g

const itemsOf = (list: Tokens.List): string[] =>
  list.items.map((item) => item.text.replace(BREAK, " ").trim())

/** `### In` with a list under it, one column each, in the order written. */
export function columnsOf(markdown: string): Fitted<ListColumn> {
  const items: ListColumn[] = []
  const rest: string[] = []
  let name: string | null = null
  for (const token of marked.lexer(bodyOf(markdown))) {
    if (token.type === "space") continue
    if (token.type === "heading" && token.depth === 3) {
      name = token.text.trim()
      continue
    }
    if (token.type === "list" && name !== null) {
      items.push({ name, items: itemsOf(token as Tokens.List) })
      name = null
      continue
    }
    if (name !== null) rest.push(`### ${name}\n`)
    name = null
    rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}

/** The section's lists of one kind; every other block is left. */
export function listOf(markdown: string, ordered: boolean): Fitted<string> {
  const items: string[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    if (token.type === "list" && (token as Tokens.List).ordered === ordered)
      items.push(...itemsOf(token as Tokens.List))
    else rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}

const LABELLED = /^\*\*(.(?:(?!:?\*\*:?\s).)*):?\*\*:?\s+(\S.*)$/s

/** `- **Label:** text`, or a table of two columns. */
export function factsOf(markdown: string): Fitted<Fact> {
  const items: Fact[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    if (token.type === "table" && (token as Tokens.Table).header.length === 2) {
      for (const row of (token as Tokens.Table).rows)
        items.push({ label: row[0]?.text ?? "", text: row[1]?.text ?? "" })
      continue
    }
    const pairs =
      token.type === "list"
        ? itemsOf(token as Tokens.List).map((item) => LABELLED.exec(item))
        : [null]
    if (pairs.every((pair) => pair !== null))
      for (const pair of pairs) items.push({ label: pair[1] ?? "", text: pair[2] ?? "" })
    else rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}

/** A step's bold opening and the words after it, which the row opens to. */
export function stepOf(item: string): { title: string; body: string } {
  const lead = /^\*\*(.(?:(?![.:]?\*\*[.:]?\s).)*)[.:]?\*\*[.:]?\s+(\S.*)$/s.exec(item)
  return lead === null ? { title: item, body: "" } : { title: lead[1] ?? "", body: lead[2] ?? "" }
}

const FIGURE_END = /,\s+|(?<!\s)\s+[(·]\s*/

/** A figure and the words after it: `120 ms, was 340 ms` is `120 ms` and `was 340 ms`. */
export function figureOf(text: string): { value: string; note: string } {
  const [first, rest] = [text.slice(0, 1), text.slice(1)]
  const cut = FIGURE_END.exec(rest)
  const note = cut === null ? "" : rest.slice(cut.index + cut[0].length)
  if (cut === null || note === "") return { value: text, note: "" }
  return { value: first + rest.slice(0, cut.index), note: note.replace(/(?<=.)\)$/, "") }
}

export type PagePiece = { title: string; markdown: string; chosen: boolean }

/** `### Name` and what stands under it, one piece each; `(chosen)` marks the option taken. */
export function piecesOf(markdown: string): Fitted<PagePiece> {
  const { intro, items } = takeawaysOf(markdown)
  return {
    items: items.map((item) => {
      const title = item.title.replace(/(?<!\s)\s*\(chosen\)$/i, "")
      return {
        title,
        markdown: item.markdown.replace(/^###.*\n?/, "").trim(),
        chosen: title !== item.title,
      }
    }),
    rest: intro,
  }
}

export type CheckItem = { text: string; ticked: boolean }

export function checksOf(markdown: string): Fitted<CheckItem> {
  const items: CheckItem[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    if (token.type !== "list") {
      rest.push(token.raw)
      continue
    }
    for (const item of (token as Tokens.List).items)
      items.push({
        text: item.text.replace(/^\[[ x]\]\s*/i, "").replace(BREAK, " "),
        ticked: item.checked === true,
      })
  }
  return { items, rest: rest.join("").trim() }
}

export type PagePicture = { alt: string; file: string }

const isPicture = (token: Token): token is Tokens.Image => token.type === "image"

/** Pictures that stand alone (`![What it shows](evidence/after.png)`), one or more a line. */
export function picturesOf(markdown: string): Fitted<PagePicture> {
  const items: PagePicture[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    const inner =
      token.type === "paragraph"
        ? ((token as Tokens.Paragraph).tokens ?? []).filter((each) => each.raw.trim() !== "")
        : []
    if (inner.length > 0 && inner.every(isPicture))
      for (const each of inner) items.push({ alt: each.text, file: each.href })
    else rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}

export type PageCode = { lang: string; file: string; text: string }

/** Code fences, ` ```ts src/export.ts `: the language, then the file it stands in. */
export function codeOf(markdown: string): Fitted<PageCode> {
  const items: PageCode[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    const [lang = "", ...file] = ((token as Tokens.Code).lang ?? "").trim().split(/\s+/)
    if (token.type === "code" && lang !== "mermaid")
      items.push({ lang, file: file.join(" "), text: (token as Tokens.Code).text })
    else rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}

const FILE_LINES = String.raw`--- .*\n\+\+\+ .*\n?`
/** What Git writes over a file's changes; a pair of changed lines further down may look the same. */
const DIFF_HEAD = new RegExp(
  `^(?:${FILE_LINES})|^diff --git .*\\n(?:index .*\\n)?(?:${FILE_LINES})?`,
)

/** A diff's file and its changed lines, without the header lines Git writes over them. */
export function diffOf({ file, text }: PageCode): { file: string; text: string } {
  const head = DIFF_HEAD.exec(text)?.[0] ?? ""
  const named = /^\+\+\+ (?:b\/)?(\S+)/m.exec(head)?.[1] ?? ""
  return {
    file: file || (named === "/dev/null" ? "" : named),
    text: text.slice(head.length),
  }
}

export type PageFile = { path: string; state: "new" | "changed" | "removed" | null; note: string }

/** One item of a file list; null when it opens with no path. */
function fileOf(item: string): PageFile | null {
  const [opening, path = ""] = /^`?([^`\s]+)`?/.exec(item) ?? [""]
  if (!/[./]/.test(path)) return null
  const after = item.slice(opening.length)
  const mark = /^\s+\((new|changed|removed)\)/i.exec(after)
  return {
    path,
    state: (mark?.[1]?.toLowerCase() ?? null) as PageFile["state"],
    note: after.slice(mark?.[0].length ?? 0).replace(/^[\s:,–—-]+/, ""),
  }
}

/** `- \`src/export.ts\` (new) what it does`; a list with a line that names no path stays a list. */
export function filesOf(markdown: string): Fitted<PageFile> {
  const items: PageFile[] = []
  const rest: string[] = []
  for (const token of marked.lexer(bodyOf(markdown))) {
    const found =
      token.type === "list" ? itemsOf(token as Tokens.List).map((item) => fileOf(item)) : [null]
    if (found.every((each) => each !== null)) items.push(...found)
    else rest.push(token.raw)
  }
  return { items, rest: rest.join("").trim() }
}
