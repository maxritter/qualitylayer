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
