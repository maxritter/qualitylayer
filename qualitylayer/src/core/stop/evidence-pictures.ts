// The recorded pictures on a drawn page. `<img data-ql-evidence="evidence/screen-….png">` names a
// screenshot QualityLayer holds; the picture itself goes in when the page is shown, exported or
// packed, from the bytes its record was made of. A file no record holds, or one that changed since,
// is not drawn: a page cannot show a picture as recorded that is not.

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
    const text = again ? "" : `<p>${PLACE}${places.length}${PLACE}</p>`
    if (!again) places.push({ file, label: labelOf(attrOf(element, "alt")) })
    return [{ from: at.startOffset, to: at.endOffset, text }]
  })
  const mark = (at: number) => `${PLACE}${at}${PLACE}`
  return {
    html: splice(html, edits),
    write: (text) =>
      places.reduce(
        (told, { file, label }, at) => told.replace(mark(at), () => `![${label}](${file})`),
        text,
      ),
    shown: (text) => places.filter((_, at) => text.includes(mark(at))),
  }
}

export type PlacedPicture = { file: string; label: string }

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
