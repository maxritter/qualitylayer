// What a person changed on a page by hand, text by text, and the words in which its agent hears of it.

import { pageUnits, type UnitSource } from "./page-units.ts"
import { type PageStyle, styleValue } from "./source-style.ts"

/** One thing the person changed by hand, as before and after. */
export type PageChange = {
  /** The heading it stands under; empty for one above them all. */
  under: string
  before: string
  after: string
  /** "aligned center", "24 px above": what else changed on it. */
  look?: string
}

const spaceWords = (value: string) => `${value.replace("px", " px")} of space above`
const LOOKS: Record<PageStyle, (value: string) => string> = {
  "text-align": (value) => `aligned ${value}`,
  "margin-top": spaceWords,
  "padding-top": spaceWords,
}

function lookOf(before: UnitSource, after: UnitSource): string {
  return (Object.keys(LOOKS) as PageStyle[])
    .flatMap((property) => {
      const now = styleValue(after.tag.style, property)
      if (now === styleValue(before.tag.style, property)) return []
      return [now === undefined ? `its own ${property} again` : LOOKS[property](now)]
    })
    .join(", ")
}

function changedPair(before: UnitSource, after: UnitSource): PageChange[] {
  const look = lookOf(before, after)
  if (before.unit.text === after.unit.text && look === "") return []
  const change = { under: before.under, before: before.unit.text, after: after.unit.text }
  return [look === "" ? change : { ...change, look }]
}

const words = ({ unit }: UnitSource) => unit.text

/** One side's words the other does not have, by the shared words they stand after. */
function onlyHere(units: readonly UnitSource[], shared: ReadonlySet<string>) {
  const groups = new Map<string, UnitSource[]>()
  let after = ""
  for (const each of units) {
    if (shared.has(words(each))) after = words(each)
    else groups.set(after, [...(groups.get(after) ?? []), each])
  }
  return groups
}

const paired = (gone: readonly UnitSource[], came: readonly UnitSource[]): PageChange[] =>
  Array.from({ length: Math.max(gone.length, came.length) }, (_, at) => ({
    under: (gone[at] ?? came[at])?.under ?? "",
    before: gone[at]?.unit.text ?? "",
    after: came[at]?.unit.text ?? "",
  }))

/** A page whose elements moved: words that are gone and words that are new, paired where they stand. */
function unlike(before: readonly UnitSource[], after: readonly UnitSource[]): PageChange[] {
  const old = new Set(before.map(words))
  const shared = new Set(after.map(words).filter((text) => old.has(text)))
  const [gone, came] = [onlyHere(before, shared), onlyHere(after, shared)]
  return [...new Set([...gone.keys(), ...came.keys()])].flatMap((at) =>
    paired(gone.get(at) ?? [], came.get(at) ?? []),
  )
}

/** What differs between two versions of a page, text by text. */
export function pageChanges(before: string, after: string): PageChange[] {
  if (before === after) return []
  const [old, now] = [pageUnits(before), pageUnits(after)]
  const alike = old.length === now.length && old.every((u, at) => u.unit.tag === now[at]?.unit.tag)
  if (!alike) return unlike(old, now)
  return old.flatMap((unit, at) => changedPair(unit, now[at] as UnitSource))
}

const LONGEST = 600
const BEFORE = "   Before: "
const AFTER = "   After: "
const flat = (text: string) => text.replace(/\s+/g, " ").trim()
const quoted = (given: string) => {
  const text = flat(given)
  return text.length > LONGEST ? `${text.slice(0, LONGEST).trimEnd()}…` : text
}

function changeLines(change: PageChange, at: number): string {
  const { under, before, after, look } = change
  const place = under === "" ? "Top of the page" : under
  const words =
    before === after
      ? [`   Text: ${quoted(after)}`]
      : [
          ...(before === "" ? [] : [`${BEFORE}${quoted(before)}`]),
          after === "" ? "   Now removed." : `${AFTER}${quoted(after)}`,
        ]
  return [`${at + 1}. ${quoted(place)}`, ...words, ...(look ? [`   Now ${look}.`] : [])].join("\n")
}

/** A comment holds 8000 characters: the rest is read on the page. */
const LIST_MAX = 7000

/** Each change with its place, before and after. */
export function listed(changes: readonly PageChange[]): string {
  const lines: string[] = []
  let length = 0
  for (const [at, change] of changes.entries()) {
    const line = changeLines(change, at)
    length += line.length + 1
    if (length > LIST_MAX)
      return [...lines, `And ${changes.length - at} more on the page.`].join("\n")
    lines.push(line)
  }
  return lines.join("\n")
}

/** What the document the page presents needs now; an approved one moves only by an amendment. */
const forDocument = (document: string, decided: boolean): string =>
  decided
    ? `${document} is approved: where it says otherwise now, propose the amendment to me.`
    : `Bring ${document} in line where it says the same or decides it.`

/**
 * The person's own changes as their agent gets them. At the Plan the page only presents what the document
 * agrees, so the document has to follow; later the words are a note beside the decision.
 */
export function changesMessage(
  changes: readonly PageChange[],
  { file, document, decided = false }: { file: string; document?: string; decided?: boolean },
): string {
  const [texts, it] = changes.length === 1 ? ["a text", "it"] : [`${changes.length} texts`, "them"]
  const head = `I changed ${texts} on ${file} myself. The page already shows ${it}; keep my words when you draw it again.`
  const follow = document === undefined ? "" : `\n${forDocument(document, decided)}`
  return `${head}${follow}\n\n${listed(changes)}`
}

/**
 * Whether `quote` is a text the person wrote on a page they changed, whole as this message tells it. A
 * part of one is not: the words beside their change were not theirs. Null for any other message.
 */
export function wroteOnPage(message: string, quote: string): boolean | null {
  if (textsChanged(message) === null) return null
  return message.split("\n").includes(`${AFTER}${flat(quote)}`)
}

/** How many texts such a message is about, for a person who reads it back; null for their own words. */
export function textsChanged(message: string): number | null {
  const said = /^I changed (?:a text|(\d+) texts) on \S+ myself\./.exec(message)
  return said && Number(said[1] ?? 1)
}
