// What of an open comment may leave with a page: nothing the page no longer shows. A comment about text
// that is gone stays here, whole; of any other one only the parts travel that a reader finds there.

import type { ArtifactAnchor, ArtifactElementRef } from "../artifact/format.ts"
import { textOf } from "./bundle.ts"
import type { Gathered } from "./gather.ts"
import { documentWords, type PageWords, pageWords, shows } from "./page-words.ts"
import type { SharedComment } from "./types.ts"

/** A field's words are its label and what was typed there, which is nobody else's to read. */
const FIELDS = new Set(["input", "select", "textarea"])

const sectionOf = ({ section, spot }: SharedComment) => section ?? spot?.section

/** The words a comment is about: those selected, else its element's own. */
export function aboutWords(comment: SharedComment): string | undefined {
  const { quote, spot } = comment
  const { text, tag = "" } = spot?.target ?? {}
  const own = FIELDS.has(tag) ? undefined : text
  // Where nothing was selected, the comment's quote is the name of its section or its element's words.
  const selected = quote === sectionOf(comment) || quote === text ? undefined : quote
  return selected || own || undefined
}

/** `h1.card.wide`: every name in it is one the page still has. */
function standsWhole(
  selector = "",
  { tag = "", has }: { tag: string | undefined; has: (name: string | undefined) => boolean },
): boolean {
  const names = selector.startsWith(tag) ? selector.slice(tag.length) : selector
  const parts = names.match(/[^.#\s>:[\]"'=]+/g) ?? []
  return parts.length > 0 && parts.every(has)
}

/** The names of an element that the page still has; its words stand in the comment's quote alone. */
function shownRef(pages: readonly PageWords[], about: string | undefined) {
  const has = (name: string | undefined): name is string =>
    name !== undefined &&
    pages.some(({ names, scripts }) => names.has(name) || scripts.includes(name.toLowerCase()))
  return ({
    id,
    testId,
    tag,
    role,
    text,
    selector,
    screen,
  }: ArtifactElementRef): ArtifactElementRef => {
    const named = selector === tag || standsWhole(selector, { tag, has })
    return {
      ...(has(id) ? { id } : {}),
      ...(has(testId) ? { testId } : {}),
      ...(tag ? { tag } : {}),
      ...(role ? { role } : {}),
      ...(text !== undefined && text === about ? { text } : {}),
      ...(selector && named ? { selector } : {}),
      ...(has(screen) ? { screen } : {}),
    }
  }
}

function shownSpot(
  spot: ArtifactAnchor,
  {
    section,
    ref,
  }: { section: string | undefined; ref: (of: ArtifactElementRef) => ArtifactElementRef },
): ArtifactAnchor {
  const { section: _section, target, targets, quote: _quote, places: _places, ...place } = spot
  return {
    ...place,
    ...(section ? { section } : {}),
    ...(target ? { target: ref(target) } : {}),
    ...(targets ? { targets: targets.map(ref) } : {}),
  }
}

/** The comment as it may leave, or null when its text is gone. */
function leaving(comment: SharedComment, pages: readonly PageWords[]): SharedComment | null {
  const onPage = (said: string) => pages.some((page) => shows(page, said))
  const about = aboutWords(comment)
  if (about !== undefined && !onPage(about)) return null
  const { remark, page, spot } = comment
  const named = sectionOf(comment)
  const section = named !== undefined && onPage(named) ? named : undefined
  const ref = shownRef(pages, about)
  return {
    remark,
    ...(about ? { quote: about } : {}),
    ...(section ? { section } : {}),
    ...(page ? { page } : {}),
    ...(spot ? { spot: shownSpot(spot, { section, ref }) } : {}),
  }
}

type Shown = Pick<Gathered, "readable" | "files" | "documents" | "comments">

/** The pages a comment can be on: its own by name, else all of them. Each is read once. */
function pagesOf({ readable, files, documents }: Shown) {
  const read = new Map<string, PageWords>()
  const once = (text: string, how: (text: string) => PageWords): PageWords => {
    const known = read.get(text) ?? how(text)
    read.set(text, known)
    return known
  }
  const every = () => [
    ...readable.map(({ html }) => once(html, pageWords)),
    ...documents.map((file) => once(textOf(file), documentWords)),
  ]
  return (name: string | undefined): PageWords[] => {
    if (name === undefined) return every()
    const own = readable.find(({ file }) => file === name)?.html
    const hidden = files.find(({ path }) => path === name)
    const html = own ?? (hidden && textOf(hidden))
    return html === undefined ? every() : [once(html, pageWords)]
  }
}

/** The comments that go along, as they go, and how many stay because their text is gone. */
export function sortedComments(shown: Shown): { go: SharedComment[]; stale: number } {
  const pages = pagesOf(shown)
  const go = shown.comments.flatMap((comment) => leaving(comment, pages(comment.page)) ?? [])
  return { go, stale: shown.comments.length - go.length }
}
