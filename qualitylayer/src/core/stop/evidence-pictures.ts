// The recorded pictures on a drawn page. `<img data-ql-evidence="evidence/screen-….png">` names a
// screenshot QualityLayer holds; the picture itself goes in when the page is shown, exported or
// packed, from the bytes its record was made of. A file no record holds, or one that changed since,
// is not drawn: a page cannot show a picture as recorded that is not.

import { WITH_NAME } from "../ship/pr-picture-names.ts"
import { attrOf, type Edit, type Element, elementsOf, escapeHtml, splice } from "./splice.ts"

const ATTRIBUTE = "data-ql-evidence"

/** The recorded pictures a page names, each once. */
export function evidenceNamed(html: string): string[] {
  if (!html.includes(ATTRIBUTE)) return []
  const named = elementsOf(html).flatMap((element) =>
    element.tagName === "img" ? (attrOf(element, ATTRIBUTE)?.trim() ?? []) : [],
  )
  return [...new Set(named)]
}

/** What stands for a page's recorded pictures in its text until the text is written: no word of a page has it. */
const PLACE = "\uE000"

/**
 * The page with a place in its text for each of these pictures, where it shows it first, and what goes
 * there. A crop or a second view of the same picture adds nothing to a text.
 */
export function placedPictures(
  html: string,
  files: ReadonlySet<string>,
): { html: string; write: (text: string) => string; shown: (text: string) => PlacedPicture[] } {
  const places: PlacedPicture[] = []
  const edits = elementsOf(html).flatMap((element): Edit[] => {
    const file = element.tagName === "img" ? attrOf(element, ATTRIBUTE)?.trim() : undefined
    const at = element.sourceCodeLocation
    if (file === undefined || !files.has(file) || !at) return []
    const again = places.some((place) => place.file === file)
    const text = again ? "" : `<p>${markOf(places.length)}</p>`
    if (!again) places.push({ file, label: labelOf(attrOf(element, "alt")) })
    return [{ from: at.startOffset, to: at.endOffset, text }]
  })
  return { html: splice(html, edits), ...inText(places, imageOf) }
}

export type PlacedPicture = { file: string; label: string }

const markOf = (at: number) => `${PLACE}${at}${PLACE}`
const imageOf = ({ file, label }: PlacedPicture) => `![${label}](${file})`

/** Writes the pictures back where a text still has their places, and says which ones those are. */
const inText = (places: readonly PlacedPicture[], as: (picture: PlacedPicture) => string) => ({
  write: (text: string) =>
    places.reduce((told, picture, at) => told.replace(markOf(at), () => as(picture)), text),
  shown: (text: string) => places.filter((_, at) => text.includes(markOf(at))),
})

/** A picture in a text, with its name under it. */
const namedImage = (picture: PlacedPicture) => `${imageOf(picture)}\\\n*${picture.label}*`

/** A description of the agent's own with the recorded pictures it does not show yet under it. */
export function withRecorded(body: string, pictures: readonly PlacedPicture[]): string {
  if (body === "") return body
  const shown = body.match(/!\[[^[\]\n]*\]\([^()\s]+|\bsrc="[^"]+"/g) ?? []
  const missing = pictures.filter(({ file }) => {
    const name = file.slice(file.lastIndexOf("/") + 1)
    return !shown.some((picture) => picture.includes(name))
  })
  return [body, ...missing.map(namedImage)].join("\n\n")
}

/** The same for the pictures a task's file shows, each with its name under it; any other one goes. */
export function placedInFile(markdown: string, files: ReadonlySet<string>) {
  const places: PlacedPicture[] = []
  const text = markdown.replace(WITH_NAME, (_, label: string, file: string) => {
    if (!files.has(file) || places.some((place) => place.file === file)) return ""
    return markOf(places.push({ file, label }) - 1)
  })
  return { text, ...inText(places, namedImage) }
}

const labelOf = (alt = "") => alt.replace(/[[\]\\\s]+/g, " ").trim() || "Screenshot"

function withPicture(image: Element, source: string): string {
  const kept = image.attrs
    .filter(({ name }) => name !== "src" && name !== "srcset")
    .map(({ name, value }) => ` ${name}="${escapeHtml(value)}"`)
    .join("")
  return `<img${kept} src="${source}">`
}

/** The page with each recorded picture in its place; `pictures` holds the ones that stand, as `data:` URLs. */
export function fillEvidencePictures(html: string, pictures: ReadonlyMap<string, string>): string {
  if (!html.includes(ATTRIBUTE)) return html
  const edits = elementsOf(html).flatMap((element): Edit[] => {
    const file = element.tagName === "img" ? attrOf(element, ATTRIBUTE)?.trim() : undefined
    const at = element.sourceCodeLocation
    if (file === undefined || !at) return []
    const source = pictures.get(file)
    const text =
      source === undefined
        ? "<span data-ql-evidence-missing>No recorded screenshot</span>"
        : withPicture(element, source)
    return [{ from: at.startOffset, to: at.endOffset, text }]
  })
  return splice(html, edits)
}
