// What differs between two versions of a page, section by section, read from their text alone: the App
// marks it on both pages and `artifact compare` says it in words.

import { spansOf, tagEnd, withoutNotes, withoutSpans } from "../spans.ts"
import { withoutDetails } from "./format-head.ts"
import { attr, decodeHtmlEntities, headOf } from "./format-html.ts"

/** A named part of a page. `id` is where the frame finds it; a page without named parts has its headings. */
export type VersionSection = { id: string; words: string; html: string }
/** One section in both pages, or in only one of them. */
export type SectionPair = { from?: VersionSection; to?: VersionSection; changed: boolean }

/** What stands above the first section. */
export const TOP = "top"
const START_TAG = /<[a-z][^\s/>]*/gi
const text = (html: string) =>
  decodeHtmlEntities(html.replace(/<[^<>]*>/g, " "))
    .replace(/\s+/g, " ")
    .trim()
const plainName = (words: string) => words.replace(/^\d+(?:[.)]\s*|\s+)/, "") || words

/** Where the element that opens at `from` ends. */
function elementEnd(html: string, from: number, name: string): number {
  const tags = new RegExp(`<(/?)${name}(?=[\\s/>])`, "gi")
  tags.lastIndex = from
  let depth = 0
  for (let found = tags.exec(html); found; found = tags.exec(html)) {
    depth += found[1] ? -1 : 1
    if (depth === 0) return Math.max(found.index, tagEnd(html, found.index))
  }
  return html.length
}

type Place = { from: number; to: number; id: string; words: string }

function labelled(html: string, start: number, end: number): Place[] {
  const places: Place[] = []
  const tags = new RegExp(START_TAG)
  tags.lastIndex = start
  for (let found = tags.exec(html); found && found.index < end; found = tags.exec(html)) {
    const close = tagEnd(html, found.index)
    if (close === -1) break
    tags.lastIndex = close
    const tag = html.slice(found.index, close)
    const words = tag.includes("data-screen-label") ? attr(tag, "data-screen-label")?.trim() : ""
    if (!words) continue
    const to = elementEnd(html, found.index, found[0].slice(1))
    places.push({ from: found.index, to, words, id: attr(tag, "id") ?? words })
    tags.lastIndex = to
  }
  // One part around all the others says nothing: the parts in it do.
  const [only] = places
  if (places.length !== 1 || !only) return places
  const inner = labelled(html, tagEnd(html, only.from), only.to)
  return inner.length > 1 ? inner : places
}

function headed(html: string): Place[] {
  const found = spansOf(html, /<h[12](?=[\s>])/i, "</h").map(({ from, to }) => ({
    ...{ from, words: text(html.slice(from, to - 3)) },
  }))
  return found.map(({ from, words }, at) => ({
    ...{ from, words, id: words, to: found[at + 1]?.from ?? html.length },
  }))
}

export function sectionsOf(page: string): VersionSection[] {
  // Its title and change note are no section, also in a page that writes no head.
  const whole = withoutDetails(page)
  const head = headOf(whole).length
  const body = withoutNotes(whole.slice(head === whole.length ? 0 : head))
  const code = [/<script(?=[\s>])/i, /<style(?=[\s>])/i].reduce(
    (html, start, at) => withoutSpans(html, spansOf(html, start, at ? "</style>" : "</script>")),
    body,
  )
  const html = code.replace(/\s+/g, " ")
  const named = labelled(html, 0, html.length)
  const places = named.length > 0 ? named : headed(html)
  const above = html.slice(0, places[0]?.from ?? html.length)
  const sections = places.map(({ from, to, id, words }) => ({
    ...{ id, words: plainName(words), html: html.slice(from, to).trim() },
  }))
  return text(above) || sections.length === 0
    ? [{ id: TOP, words: "Heading", html: above.trim() }, ...sections]
    : sections
}

/** The same section in both: by its id, by its name, else by its place among the ones left over. */
function partners(from: readonly VersionSection[], to: readonly VersionSection[]) {
  const pairs = new Map<VersionSection, VersionSection>()
  const left = new Set(to)
  const pair = (a: VersionSection, b: VersionSection) => {
    pairs.set(a, b)
    left.delete(b)
  }
  for (const key of ["id", "words"] as const)
    for (const a of from.filter((each) => !pairs.has(each))) {
      const b = [...left].find((each) => each[key] === a[key])
      if (b) pair(a, b)
    }
  let next = to[0]
  for (const a of from) {
    if (!pairs.has(a) && next && left.has(next)) pair(a, next)
    const b = pairs.get(a)
    if (b) next = to[to.indexOf(b) + 1]
  }
  return pairs
}

/** Every section of both pages, in the order of the newer one; a section that is gone follows its neighbour. */
export function pairSections(fromPage: string, toPage: string): SectionPair[] {
  const [from, to] = [sectionsOf(fromPage), sectionsOf(toPage)]
  const pairs = partners(from, to)
  const back = new Map([...pairs].map(([a, b]) => [b, a]))
  const out: SectionPair[] = to.map((b) => {
    const a = back.get(b)
    return a ? { from: a, to: b, changed: a.html !== b.html } : { to: b, changed: true }
  })
  for (const [at, a] of from.entries()) {
    if (pairs.has(a)) continue
    const before = from[at - 1]
    const place = before ? out.findIndex((pair) => pair.from === before) : -1
    out.splice(place + 1, 0, { from: a, changed: true })
  }
  return out
}

/** One change in a few words: the section, and where it is new or gone. */
export function changeWords({ from, to }: SectionPair, newer: number): string {
  if (!from) return `${to?.words}, new in version ${newer}`
  if (!to) return `${from.words}, gone in version ${newer}`
  return from.words === to.words ? to.words : `${from.words} → ${to.words}`
}
