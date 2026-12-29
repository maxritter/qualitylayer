// Shared by factory validation, pinned briefs and the Studio. The outline names the content.
// Older files also specified its appearance. Read those tags so they never reach a title.
import { withoutNotes } from "../spans.ts"
import { groupProblems, sectionProblems } from "./outline-problems.ts"
import {
  type OutlineGroup,
  type OutlineProblem,
  type OutlineSection,
  sectionAt,
} from "./outline-section.ts"
import { applyTag, headingOf, ignored, tagsIn } from "./outline-tags.ts"
import { exactTitle, PAGE_PARTS, type PagePart, type PageSurface } from "./page-parts.ts"

export type { OutlineProblem, OutlineSection } from "./outline-section.ts"
export { sectionAt } from "./outline-section.ts"
export { type PageSurface, titleKey } from "./page-parts.ts"

export type PageOutline = {
  /** Under the page's own heading: what applies to the whole page. */
  intro: string
  sections: OutlineSection[]
  problems: OutlineProblem[]
}

/** Far more words than 24 sections take; a longer file is not an outline. */
const MAX_PAGE_LENGTH = 64_000

/** A comment or code fence that has not ended yet; a fence closes with its own mark. */
type OpenBlock = { kind: "comment" | "code block"; line: number; mark: string }

/** What the lines read so far have given. */
type Reading = {
  surface: PageSurface
  sections: OutlineSection[]
  problems: OutlineProblem[]
  /** Where the words under the latest heading go; the intro before the first one. */
  hint: string[]
  /** The page's own heading has been read. */
  named: boolean
  current: OutlineSection | null
  group: OutlineGroup | null
  open: OpenBlock | null
}

/** Gives the words read since the latest heading to its section or group. */
function closeHeading({ current, group, hint }: Reading): void {
  const under = current ?? group
  if (under !== null) under.hint = hint.join("\n").trim()
}

const headed = (text: string) =>
  headingOf(
    text
      .replace(/^\s*#+\s+/, "")
      .replace(/(?<=\s)#+$/, "")
      .trim(),
  )

function readSection(reading: Reading, text: string, line: number): void {
  const { surface, problems } = reading
  closeHeading(reading)
  const { title, tags, slip } = headed(text)
  const section = sectionAt(exactTitle(title, surface), line)
  section.group = reading.group
  const wrong = [slip, ...tags.map((tag) => applyTag(section, tag, surface))]
  for (const message of wrong) if (message !== null) problems.push({ line, message })
  reading.current = section
  reading.hint = []
  reading.sections.push(section)
}

/** `# Title`: the page's own heading when it comes first, else a group. */
function readGroup(reading: Reading, text: string, line: number): void {
  const { problems } = reading
  const { title, tags, slip } = headed(text)
  const isPageHeading = !reading.named && reading.current === null
  reading.named = true
  closeHeading(reading)
  if (!isPageHeading) {
    reading.group = { title, line, hint: "" }
    reading.current = null
    reading.hint = []
  }
  if (slip !== null) problems.push({ line, message: slip })
  for (const tag of tags)
    if (!ignored(tag)) problems.push({ line, message: `Put "${tag}" on a section.` })
}

/** Tags written under the heading would only reach the agent as words. */
function misplacedTags(reading: Reading, text: string): string | null {
  const { current, hint, surface } = reading
  const isFirstWords = current !== null && hint.join("").trim() === ""
  if (!isFirstWords || !/^[`a-z].*[^.!?]$/.test(text)) return null
  const bare = text
    .replace(/`\s*(?:,\s*)?`/g, ", ")
    .replace(/`/g, "")
    .trim()
  const tags = tagsIn(bare)
  const reads = (tag: string) => applyTag(sectionAt("", 0), tag, surface) === null
  if (tags.every(ignored) || !tags.every(reads)) return null
  return `Put it in the heading: ## ${current.title} (${bare})`
}

function readWords(reading: Reading, text: string, line: number): void {
  if (text.trim() !== "" && reading.current !== null) reading.current.end = line
  const message = misplacedTags(reading, text)
  if (message !== null) reading.problems.push({ line, message })
  reading.hint.push(text)
}

const fenceMark = (text: string) => /^\s*(`{3,}|~{3,})/.exec(text)?.[1]

/** A line outside comments and code. */
function readOutlineLine(reading: Reading, text: string, line: number): void {
  const mark = fenceMark(text)
  if (mark !== undefined) {
    reading.open = { kind: "code block", line, mark }
    readWords(reading, text, line)
  } else if (text.includes("<!--")) reading.open = { kind: "comment", line, mark: "-->" }
  else if (/^ {0,3}##\s+\S/.test(text)) readSection(reading, text, line)
  else if (/^ {0,3}#\s+\S/.test(text)) readGroup(reading, text, line)
  else {
    if (/^ {0,3}##?[^#\s\d]/.test(text)) {
      const message = `Put a space after "${/#+/.exec(text)?.[0]}".`
      reading.problems.push({ line, message })
    }
    readWords(reading, text, line)
  }
}

function readLine(reading: Reading, raw: string, line: number): void {
  const { open } = reading
  if (open === null) {
    readOutlineLine(reading, withoutNotes(raw).trimEnd(), line)
  } else if (open.kind === "comment") {
    if (raw.includes(open.mark)) reading.open = null
  } else {
    const text = raw.trimEnd()
    if (fenceMark(text)?.startsWith(open.mark)) reading.open = null
    readWords(reading, text, line)
  }
}

export function parsePageOutline(source: string, surface: PageSurface): PageOutline {
  if (source.length > MAX_PAGE_LENGTH) {
    const message = `A page has at most ${MAX_PAGE_LENGTH} characters; this one has ${source.length}.`
    return { intro: "", sections: [], problems: [{ line: 1, message }] }
  }
  const intro: string[] = []
  const sections: OutlineSection[] = []
  const problems: OutlineProblem[] = []
  const reading: Reading = {
    surface,
    sections,
    problems,
    hint: intro,
    named: false,
    current: null,
    group: null,
    open: null,
  }
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/)
  for (const [index, raw] of lines.entries()) readLine(reading, raw, index + 1)
  closeHeading(reading)
  const { open } = reading
  if (open !== null)
    problems.push({
      line: open.line,
      message: `This ${open.kind} has no end, so nothing after it is read. Close it with "${open.mark}".`,
    })
  if (sections.length === 0)
    problems.push({ line: 1, message: `No section yet. Start one with "## Goal".` })
  return {
    intro: intro.join("\n").trim(),
    sections,
    problems: [
      ...problems,
      ...groupProblems(sections, surface),
      ...sectionProblems(sections, surface),
    ].toSorted((a, b) => a.line - b.line),
  }
}

/** Only the author's own Implement sections travel to the next page. */
export function drawingSections(outline: PageOutline, surface: PageSurface) {
  return surface === "build"
    ? outline.sections.filter((section) => section.part === null)
    : outline.sections
}

export type PageEntry = {
  title: string
  part: PagePart | null
  /** The outline's section; null for a part QualityLayer added because the outline leaves it out. */
  section: OutlineSection | null
}

/**
 * The page in order: the outline as written, and the parts that always stay where it names none. They
 * stand before the first group, so none of them reads as part of it.
 */
export function pageEntries(outline: PageOutline, surface: PageSurface): PageEntry[] {
  const parts = PAGE_PARTS[surface]
  const wanted = outline.sections.filter(({ leaveOut }) => !leaveOut)
  const written = wanted.map((section) => ({
    title: section.title,
    part: parts.find((part) => part.id === section.part) ?? null,
    section,
  }))
  const missing = parts
    .filter((part) => part.always && !written.some((entry) => entry.part?.id === part.id))
    .map((part) => ({ title: part.title, part, section: null }))
  const lead = missing.filter((entry) => entry.part.id === "summary")
  return [
    ...lead,
    ...written.filter((entry) => entry.section.group === null),
    ...missing.filter((entry) => entry.part.id !== "summary"),
    ...written.filter((entry) => entry.section.group !== null),
  ]
}
