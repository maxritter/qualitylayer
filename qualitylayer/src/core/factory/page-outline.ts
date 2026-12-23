// A factory's own page as a Markdown outline (`pages/plan.md`): each `## ` heading is a section, in
// the order written. Parentheses at its end hold its tags: the format, when it may be left out, how it
// stands on the page, or the QualityLayer part it stands for. A further `# ` heading starts a group.
// The words under a heading instruct the agent.
// Pure and browser-safe: the engine, `factory validate` and the Studio read the same outline.

import { ICON_NAMES, type IconName } from "./icon-names.ts"
import { NAMED_FORMATS, PAGE_FORMATS, type PageFormat } from "./page-formats.ts"

export type PageSurface = "plan" | "build" | "verify"

export type OutlineSection = {
  title: string
  /** 1-based lines in the file: the heading, and the last line that belongs to the section. */
  line: number
  end: number
  format: PageFormat
  /** Whether the author wrote the format, or `text` is the default. */
  formatWritten: boolean
  /** The names the author gives the format's parts: a table's columns, the lists, the labels. */
  names: string[]
  /** `needed`, or the author's words after `only if`; null when the section is always written. */
  onlyIf: string | null
  folded: boolean
  /** Beside the next section that is half too, where the page is wide enough. */
  half: boolean
  /** The section's own mark in place of its format's. */
  icon: IconName | null
  /** The group it stands in; null before the first one. */
  group: OutlineGroup | null
  /** The QualityLayer part this section stands for, by its id. */
  part: string | null
  /** A building block that draws the section. */
  block: string | null
  hint: string
}

/** `# Operations (folded)`: a heading over the sections that follow it, on the page alone. */
export type OutlineGroup = {
  title: string
  line: number
  folded: boolean
  icon: IconName | null
  hint: string
}

export type OutlineProblem = { line: number; message: string }

export type PageOutline = {
  /** Under the page's own heading: what applies to the whole page. */
  intro: string
  /** `# Plan (wide)`: past the usual measure; `(compact)`: the sections closer together. */
  wide: boolean
  compact: boolean
  sections: OutlineSection[]
  problems: OutlineProblem[]
}

export type PagePart = {
  id: string
  title: string
  /** The person decides on it, so an outline that leaves it out gets it back. */
  always: boolean
  /** When the part has something to show; absent when it always does. */
  when?: string
}

/** QualityLayer's own parts of each page, in Standard's order. */
export const PAGE_PARTS: Record<PageSurface, readonly PagePart[]> = {
  plan: [
    { id: "summary", title: "Summary", always: true },
    { id: "done means", title: "Done means", always: true },
    { id: "decided with you", title: "Decided with you", always: true },
    { id: "reviews", title: "Reviews", always: true, when: "a review ran" },
  ],
  build: [
    { id: "slices", title: "Slices", always: true },
    { id: "known limits", title: "Known limits", always: true, when: "there are any" },
    {
      id: "decided while building",
      title: "Decided while building",
      always: true,
      when: "there are any",
    },
  ],
  verify: [
    { id: "why", title: "Why", always: false },
    { id: "code", title: "Code", always: true },
    { id: "diagrams", title: "Diagrams", always: false },
    { id: "interface", title: "Interface", always: true, when: "a screen changed" },
    { id: "done means", title: "Done means", always: true },
    { id: "checks", title: "Checks", always: true },
  ],
}

/** What QualityLayer writes in each file beside the parts; a second section of that name would break it. */
const KEPT_TITLES: Record<PageSurface, readonly string[]> = {
  plan: ["Added while building"],
  build: ["Summary"],
  verify: ["Changed from the Plan", "Ship"],
}

export const MAX_PAGE_SECTIONS = 24
/** Far more words than 24 sections take; a longer file is not an outline. */
const MAX_PAGE_LENGTH = 64_000
/** Records may be closed; every other part is what the person decides on, so it stays open. */
const FOLDABLE = new Set([
  "decided with you",
  "reviews",
  "known limits",
  "decided while building",
  "checks",
])

/** The parts that are a few lines of words; the others need the page's width. */
const HALF_PARTS = new Set(["summary", "why"])

const partsOf = (surface: PageSurface) => PAGE_PARTS[surface]
const ALL_PARTS = new Set(Object.values(PAGE_PARTS).flatMap((parts) => parts.map(({ id }) => id)))
/** Titles are one section when only case, spaces or punctuation differ, as their anchors are. */
export const titleKey = (title: string) =>
  title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || title
/** The Plan's headings that QualityLayer reads by their exact name, however an outline spells them. */
const READ_TITLES = [
  "Your request",
  "Problem",
  "What breaks",
  "Scope",
  "Interface",
  "Diagrams",
  "Prerequisites",
  "Engineering decisions",
  "Decisions made for you",
]
const exactTitle = (title: string, surface: PageSurface) =>
  (surface === "plan" && READ_TITLES.find((each) => titleKey(each) === titleKey(title))) || title

function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, at) => at)
  for (let i = 1; i <= a.length; i += 1) {
    const next = [i]
    for (let j = 1; j <= b.length; j += 1)
      next[j] = Math.min(
        (row[j] ?? 0) + 1,
        (next[j - 1] ?? 0) + 1,
        (row[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
      )
    row = next
  }
  return row[b.length] ?? 0
}

const wordOf = (tag: string) => (tag.split(":")[0] ?? "").trim().toLowerCase()
/** `done-means`, as factory.yaml's `sections` names it, is `done means` too. */
const partIdOf = (tag: string) => tag.toLowerCase().replace(/[-_]+/g, " ")
const isFormat = (word: string): word is PageFormat =>
  (PAGE_FORMATS as readonly string[]).includes(word)
/** The nearest known word: fewest letters apart, then the one of the same length (`tabel` is `table`). */
function near<T extends string>(word: string, from: readonly T[], by: number): T | undefined {
  if (word.length < 5) return undefined
  const apart = (each: T) => distance(word, each) + Math.abs(word.length - each.length) / 100
  return from
    .filter((each) => distance(word, each) <= by)
    .toSorted((a, b) => apart(a) - apart(b))[0]
}
/** A misspelt format. A word that names parts is surely one; alone, `teams` belongs to the title. */
const nearFormat = (tag: string) => near(wordOf(tag), PAGE_FORMATS, tag.includes(":") ? 2 : 1)
const CONDITION = /^(?:only when|if|when|unless|optional|needed)\b/i
/** What only the page's own heading takes. */
const PAGE_TAG = /^(?:wide|compact)$/i
const OPTION = /^(?:folded|half|icon:.*|block:.*|only if\b.*)$/i

/** Whether a comma after this tag may be part of it: between names, or in the words of a condition. */
function goesOn(tag: string, piece: string): boolean {
  if (OPTION.test(piece) || /^only if needed$/i.test(tag)) return false
  if (/^only if\b/i.test(tag))
    return !isFormat(wordOf(piece)) && !ALL_PARTS.has(piece.toLowerCase())
  return tag.includes(":") && !/^(?:icon|block):/i.test(tag)
}

/** `table: Risk, What we do, only if needed`: a comma ends a tag unless the tag goes on after it. */
function tagsIn(inner: string): string[] {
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
    return (
      isFormat(word) ||
      ALL_PARTS.has(partIdOf(word)) ||
      nearFormat(tag) !== undefined ||
      OPTION.test(tag) ||
      PAGE_TAG.test(tag) ||
      CONDITION.test(tag)
    )
  })

function unknownTag(tag: string, surface: PageSurface): string {
  if (CONDITION.test(tag)) {
    const when = /^(?:only when|if|when)\s+(\S.*)$/i.exec(tag)?.[1] ?? "needed"
    return `Write "only if ${when}" in place of "${tag}".`
  }
  if (PAGE_TAG.test(tag)) return `"${tag}" is for the whole page: # Plan (${tag})`
  const said = `"${tag}" is not a format.`
  const meant = nearFormat(tag)
  if (wordOf(tag) === "code")
    return `"code" is a part of Verify's page. For a code block write "snippet".`
  if (meant === undefined && ALL_PARTS.has(partIdOf(wordOf(tag))))
    return `"${tag}" is not on this page. It has ${partsOf(surface)
      .map((part) => part.id)
      .join(", ")}.`
  if (meant === undefined) return `${said} Use ${PAGE_FORMATS.join(", ")}.`
  return `${said} Did you mean "${[meant, ...tag.split(":").slice(1)].join(":")}"?`
}

/** What to say about an icon name the App has no drawing for. */
export function unknownIcon(name: string): string {
  const meant = near(name, ICON_NAMES, 2)
  return meant === undefined
    ? `"${name}" is not in the icon set. Some that are: shield, flag, target, bug, database, terminal.`
    : `"${name}" is not in the icon set. Did you mean "icon: ${meant}"?`
}

/** Reads `icon: shield` into a section or a group; returns what is wrong with it, or null. */
function applyIcon(to: { icon: IconName | null }, tag: string): string | null {
  const name = tag.slice("icon:".length).trim().toLowerCase()
  to.icon = ICON_NAMES.find((each) => each === name) ?? null
  return to.icon === null ? unknownIcon(name) : null
}

/** The format or the block that draws the section; there is one. */
const drawnBy = (section: OutlineSection) =>
  section.block !== null ? `block: ${section.block}` : section.formatWritten ? section.format : null

function applyFormat(section: OutlineSection, tag: string, word: PageFormat): string | null {
  const other = drawnBy(section)
  if (other !== null)
    return `One format a section: "${other}" or "${word}". The agent may still add a diagram or an artifact.`
  section.format = word
  section.formatWritten = true
  section.names = tag
    .slice(word.length)
    .replace(/^\s*:/, "")
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "")
  return section.names.length > 0 && !NAMED_FORMATS.has(word)
    ? `"${word}" takes no names. Write them under the heading.`
    : null
}

/** Reads one tag into the section; returns what is wrong with it, or null. */
function applyTag(section: OutlineSection, tag: string, surface: PageSurface): string | null {
  const lower = tag.toLowerCase()
  if (lower === "folded") section.folded = true
  else if (lower === "half") section.half = true
  else if (lower.startsWith("icon:")) return applyIcon(section, tag)
  else if (/^only if\b/.test(lower)) {
    section.onlyIf = tag.slice("only if".length).trim()
    if (section.onlyIf === "") return `Say when: "only if needed", "only if the UI changes".`
  } else if (partsOf(surface).some((part) => part.id === partIdOf(tag)))
    section.part = partIdOf(tag)
  else if (lower.startsWith("block:")) {
    const other = drawnBy(section)
    if (other !== null) return `One format a section: "${other}" or "${tag}".`
    section.block = tag.slice("block:".length).trim()
    if (section.block === "") return `Name the building block: "block: ql/plan/threat-matrix".`
  } else {
    const word = wordOf(tag)
    return isFormat(word) ? applyFormat(section, tag, word) : unknownTag(tag, surface)
  }
  return null
}

function partMessage(section: OutlineSection, always: boolean): string | null {
  if (section.part === null) return null
  const own = section.icon === null ? drawnBy(section) : `icon: ${section.icon}`
  if (own !== null) return `"${section.title}" is drawn by QualityLayer. Take "${own}" away.`
  if (section.half && !HALF_PARTS.has(section.part))
    return `"${section.title}" needs the page's width. Take "half" away.`
  if (section.group?.folded)
    return `A folded group would hide "${section.title}". Move it before line ${section.group.line}.`
  if (section.folded && !FOLDABLE.has(section.part)) return `"${section.title}" always stays open.`
  if (section.onlyIf !== null && always)
    return `"${section.title}" is always there. Take "only if" away.`
  return null
}

export function sectionAt(title: string, line: number): OutlineSection {
  return {
    title,
    line,
    end: line,
    format: "text",
    formatWritten: false,
    names: [],
    onlyIf: null,
    folded: false,
    half: false,
    icon: null,
    group: null,
    part: null,
    block: null,
    hint: "",
  }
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

const LONE_TAGS: ReadonlySet<string> = new Set([
  ...PAGE_FORMATS,
  "folded",
  "half",
  "wide",
  "compact",
])

/** Parentheses that hold no tag and still mean one, so the slip would stand in the page's title. */
function slipOf(inner: string): string | null {
  const commas = inner.replaceAll(";", ",")
  if (commas !== inner && holdsTags(tagsIn(commas)))
    return `Put commas between the tags: (${commas})`
  const words = inner.trim().split(/\s+/)
  if (words.length > 1 && words.every((word) => LONE_TAGS.has(word.toLowerCase())))
    return `Put commas between the tags: (${words.join(", ")})`
  const [word = "", next = ""] = words
  const tag = word.toLowerCase()
  const named = isFormat(tag) && NAMED_FORMATS.has(tag) && /^\p{Lu}/u.test(next)
  const icon = tag === "icon" && ICON_NAMES.some((each) => each === next.toLowerCase())
  if (named || icon || (tag === "block" && next.includes("/")))
    return `Put a colon after "${tag}": (${tag}: ${inner.trim().slice(word.length).trim()})`
  return tag === "fold" && next === "" ? `Write "folded" in place of "fold".` : null
}

/** `Risks (table, only if needed)`: the title, the tags in its parentheses, and a slip in them. */
function headingOf(text: string): { title: string; tags: string[]; slip: string | null } {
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

/** `# Plan (wide)` and `# Operations (folded, icon: terminal)`: the page's heading, or a group's. */
function applyHead(
  head: OutlineGroup | { wide: boolean; compact: boolean },
  tag: string,
): string | null {
  const lower = tag.toLowerCase()
  if ("wide" in head) {
    if (lower === "wide") head.wide = true
    else if (lower === "compact") head.compact = true
    else return `The page's heading takes "wide" and "compact". Put "${tag}" on a section.`
    return null
  }
  if (lower === "folded") head.folded = true
  else if (lower.startsWith("icon:")) return applyIcon(head, tag)
  else return `A group takes "folded" and "icon". Put "${tag}" on a section.`
  return null
}

/** A group under a part's own title would read as that part, whatever stands in it. */
function groupProblems(sections: OutlineSection[], surface: PageSurface): OutlineProblem[] {
  const groups = new Set(sections.flatMap(({ group }) => group ?? []))
  return [...groups]
    .filter(({ title }) =>
      partsOf(surface).some((part) => titleKey(part.title) === titleKey(title)),
    )
    .map(({ title, line }) => ({
      line,
      message: `"${title}" is a part of this page. Choose another title for the group.`,
    }))
}

/** What stands wrong between sections that are each fine alone, and with QualityLayer's parts. */
function sectionProblems(sections: OutlineSection[], surface: PageSurface): OutlineProblem[] {
  const problems: OutlineProblem[] = []
  sections.forEach((section, at) => {
    const named = partsOf(surface).find((part) => titleKey(part.title) === titleKey(section.title))
    const own = section.part ?? named?.id ?? null
    // The file keeps the part's Standard heading, so no other section may carry that title.
    if (named !== undefined && named.id !== own)
      problems.push({
        line: section.line,
        message: `"${named.title}" is another part of this page. Choose another title.`,
      })
    section.part = own
    if (own === null && KEPT_TITLES[surface].some((t) => titleKey(t) === titleKey(section.title)))
      problems.push({
        line: section.line,
        message: `QualityLayer writes "${section.title}" itself. Choose another title.`,
      })
    if (section.folded && section.half)
      problems.push({
        line: section.line,
        message: `A fold takes the page's width. Take "half" or "folded" away.`,
      })
    const always = partsOf(surface).some((part) => part.id === own && part.always)
    const message = partMessage(section, always)
    if (message !== null) problems.push({ line: section.line, message })
    const earlier = sections.slice(0, at)
    const twin = earlier.find((each) => titleKey(each.title) === titleKey(section.title))
    const same = earlier.find((each) => own !== null && each.part === own)
    if (twin !== undefined)
      problems.push({
        line: section.line,
        message: `"${section.title}" is already used in line ${twin.line}.`,
      })
    else if (same !== undefined)
      problems.push({
        line: section.line,
        message: `Line ${same.line} already shows "${own}".`,
      })
  })
  const over = sections[MAX_PAGE_SECTIONS]
  if (over !== undefined)
    problems.push({
      line: over.line,
      message: `A page has at most ${MAX_PAGE_SECTIONS} sections; this one has ${sections.length}.`,
    })
  return problems
}

export function parsePageOutline(source: string, surface: PageSurface): PageOutline {
  if (source.length > MAX_PAGE_LENGTH) {
    const message = `A page has at most ${MAX_PAGE_LENGTH} characters; this one has ${source.length}.`
    return {
      intro: "",
      wide: false,
      compact: false,
      sections: [],
      problems: [{ line: 1, message }],
    }
  }
  const problems: OutlineProblem[] = []
  const sections: OutlineSection[] = []
  const intro: string[] = []
  let hint: string[] = intro
  const page = { wide: false, compact: false }
  let named = false
  let current: OutlineSection | null = null
  let group: OutlineGroup | null = null
  /** The open comment's or code fence's line; a fence closes with its own mark. */
  let comment: number | null = null
  let fence: { line: number; mark: string } | null = null
  const close = () => {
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
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/)
  for (const [index, raw] of lines.entries()) {
    const line = index + 1
    if (comment !== null) {
      if (raw.includes("-->")) comment = null
      continue
    }
    const text: string = fence === null ? raw.replace(/<!--.*?-->/g, "").trimEnd() : raw.trimEnd()
    const mark: string | undefined = /^\s*(`{3,}|~{3,})/.exec(text)?.[1]
    if (fence !== null) {
      if (mark?.startsWith(fence.mark)) fence = null
    } else if (mark !== undefined) fence = { line, mark }
    else if (text.includes("<!--")) {
      comment = line
      continue
    } else if (/^ {0,3}##?[^#\s\d]/.test(text)) {
      problems.push({ line, message: `Put a space after "${/#+/.exec(text)?.[0]}".` })
    } else if (/^ {0,3}##\s+\S/.test(text)) {
      close()
      const { title, tags, slip } = headed(text)
      const section = sectionAt(exactTitle(title, surface), line)
      section.group = group
      const wrong = [slip, ...tags.map((tag) => applyTag(section, tag, surface))]
      for (const message of wrong) if (message !== null) problems.push({ line, message })
      current = section
      hint = []
      sections.push(section)
      continue
    } else if (/^ {0,3}#\s+\S/.test(text)) {
      const { title, tags, slip } = headed(text)
      const first = !named && current === null
      named = true
      close()
      if (!first) {
        group = { title, line, folded: false, icon: null, hint: "" }
        current = null
        hint = []
      }
      const head = first || group === null ? page : group
      const wrong = [slip, ...tags.map((tag) => applyHead(head, tag))]
      for (const message of wrong) if (message !== null) problems.push({ line, message })
      continue
    }
    if (text.trim() !== "" && current !== null) current.end = line
    // Tags written under the heading would only reach the agent as words.
    const bare = text
      .replace(/`\s*(?:,\s*)?`/g, ", ")
      .replace(/`/g, "")
      .trim()
    if (current !== null && hint.join("").trim() === "" && /^[`a-z].*[^.!?]$/.test(text)) {
      const tags = tagsIn(bare)
      if (tags.length > 0 && tags.every((tag) => applyTag(sectionAt("", 0), tag, surface) === null))
        problems.push({ line, message: `Put it in the heading: ## ${current.title} (${bare})` })
    }
    hint.push(text)
  }
  close()
  const open = fence?.line ?? comment
  if (open !== null)
    problems.push({
      line: open,
      message: `This ${fence === null ? "comment" : "code block"} has no end, so nothing after it is read. Close it with "${fence?.mark ?? "-->"}".`,
    })
  if (sections.length === 0)
    problems.push({ line: 1, message: `No section yet. Start one with "## Goal".` })
  return {
    intro: intro.join("\n").trim(),
    ...page,
    sections,
    problems: [
      ...problems,
      ...groupProblems(sections, surface),
      ...sectionProblems(sections, surface),
    ].toSorted((a, b) => a.line - b.line),
  }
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
  const written = outline.sections.map((section) => ({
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
