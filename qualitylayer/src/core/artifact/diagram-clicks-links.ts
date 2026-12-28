// Which parts a drawing connects, read from the drawing itself (diagram-clicks.ts sends this to the page).

export type Link = {
  from: Element | null
  to: Element | null
  /** An arrow at each end. */
  both: boolean
  words: string
  /** The line, first, and its words. */
  shapes: Element[]
}

export function wordsIn(elements: Iterable<Element>): string {
  return [...elements]
    .map((element) => element.textContent ?? "")
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}

/** How far a point is from a part's edge, in screen pixels. */
export function farFrom(part: Element, { x, y }: DOMPoint): number {
  const box = part.getBoundingClientRect()
  const beside = Math.max(box.left - x, x - box.right)
  const above = Math.max(box.top - y, y - box.bottom)
  return beside > 0 || above > 0
    ? Math.hypot(Math.max(beside, 0), Math.max(above, 0))
    : Math.abs(Math.max(beside, above))
}

/** The part a line touches at one of its ends; Mermaid names it only in some kinds of diagram. */
export function partAt(parts: Element[], line: SVGPathElement, at: number): Element | null {
  const place = line.getPointAtLength(at).matrixTransform(line.getScreenCTM() ?? undefined)
  const [closest] = parts
    .map((part) => ({ part, far: farFrom(part, place) }))
    .sort((a, b) => a.far - b.far)
  return closest !== undefined && closest.far < 22 ? closest.part : null
}

export function drawnLinks(svg: Element): Link[] {
  const parts = [...svg.querySelectorAll("[data-ql-part]")]
  return [...svg.querySelectorAll<SVGPathElement>("path[data-edge]")].map((line) => {
    const id = line.getAttribute("data-id")
    const labels = [...svg.querySelectorAll(".edgeLabels .label")].filter(
      (label) => label.getAttribute("data-id") === id,
    )
    return {
      from: partAt(parts, line, 0),
      to: partAt(parts, line, line.getTotalLength()),
      both: /point/i.test(line.getAttribute("marker-start") ?? ""),
      words: wordsIn(labels),
      shapes: [line, ...labels],
    }
  })
}

/** The messages of a sequence, in their order. Mermaid writes a message's words before its line. */
export function messagesIn(svg: Element): Link[] {
  const parts = [...svg.querySelectorAll("[data-ql-part]")]
  const speaker = (name: string | null) =>
    parts.find((part) => part.getAttribute("data-ql-part") === name) ?? null
  return [...svg.querySelectorAll("[data-ql-step]")].map((line) => {
    const words: Element[] = []
    let before = line.previousElementSibling
    while (before?.classList.contains("messageText")) {
      words.unshift(before)
      before = before.previousElementSibling
    }
    return {
      from: speaker(line.getAttribute("data-from")),
      to: speaker(line.getAttribute("data-to")),
      both: false,
      words: wordsIn(words),
      shapes: [line, ...words],
    }
  })
}

export function linksIn(svg: Element): Link[] {
  return svg.querySelector("[data-ql-step]") === null ? drawnLinks(svg) : messagesIn(svg)
}
