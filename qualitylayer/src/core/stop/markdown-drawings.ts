// What a drawn page draws, by the section that holds it: words cannot say it, so an export gives each a
// picture.

import { attrOf, bodyOf, type Element, isElement, viewOf, within } from "./markdown-nodes.ts"

export type PageSection = { id: string; label: string }

/** What is read of a page: all of it, or one part, in one of its states. */
export type PagePart = {
  /** Only this part: a section's id or its label. */
  part?: string
  /** The state to read of a page that declares some; its first without one. */
  state?: string
}

/** What a page draws and words cannot say: a picture, a chart, a screen, a bar. */
const draws = (element: Element): boolean => {
  if (viewOf(element) !== undefined) return true
  if (attrOf(element, "aria-hidden") === "true") return false
  if (/^(?:img|svg|canvas|video|button|input|select)$/.test(element.tagName)) return true
  if (attrOf(element, "role") === "img") return true
  return element.childNodes.length === 0 && attrOf(element, "style") !== undefined
}

/** The page's body, or the part of it that is asked for. */
export function rootOf(html: string, { part, state }: PagePart): Element | null {
  const body = bodyOf(html, state)
  if (body === null || part === undefined) return body
  const all = within(body)
  return (
    all.find((each) => attrOf(each, "id") === part) ??
    all.find((each) => attrOf(each, "data-screen-label") === part) ??
    null
  )
}

export const sectionOf = (element: Element): PageSection | null => {
  const id = attrOf(element, "id")?.trim()
  const label = attrOf(element, "data-screen-label")?.trim()
  return id && label ? { id, label } : null
}

/** What a page draws: the sections that hold a drawing, and whether one stands outside all of them. */
type Drawings = { sections: PageSection[]; loose: boolean }

/** Where a Markdown export needs pictures, in the whole page or in one part of it. */
export function drawings(html: string, asked: PagePart = {}): Drawings {
  const root = rootOf(html, asked)
  if (root === null) return { sections: [], loose: false }
  const sections: PageSection[] = []
  let loose = false
  // The innermost section holds the drawing; one around several others would show it twice.
  const visit = (parent: Element, inside: PageSection | null) => {
    for (const node of parent.childNodes) {
      if (!isElement(node)) continue
      const section = sectionOf(node) ?? inside
      if (draws(node)) {
        if (section === null) loose = true
        else if (!sections.some(({ id }) => id === section.id)) sections.push(section)
      } else visit(node, section)
    }
  }
  visit(root, sectionOf(root))
  return { sections, loose }
}
