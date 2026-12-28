import { type Finding, pathOf, textOf } from "./check-overflow-dom.ts"
import { measureControlOverflow } from "./check-overflow-measure.ts"

type SpillHit = { el: Element; axis: string; by: number; detail: string }

export function squeezedTitleHits(tolerance: number): SpillHit[] {
  if (window.innerWidth < 900) return []
  const hits: SpillHit[] = []
  for (const title of document.querySelectorAll(".tb-head .tb-title")) {
    const box = title.getBoundingClientRect()
    if (box.height > tolerance && box.width < 40)
      hits.push({ el: title, axis: "x", by: 40 - box.width, detail: "task name squeezed away" })
  }
  return hits
}

export function controlSpillHit(el: Element, tolerance: number): SpillHit | null {
  const cs = getComputedStyle(el)
  if (cs.display === "none" || cs.visibility === "hidden" || cs.display === "contents") return null
  const box = el.getBoundingClientRect()
  if (box.width <= tolerance || box.height <= tolerance) return null
  const { over, detail } = measureControlOverflow(el, box, tolerance)
  if (/auto|scroll/.test(cs.overflowX)) over.x = 0
  if (/auto|scroll/.test(cs.overflowY)) over.y = 0
  if (over.x > tolerance) return { el, axis: "x", by: over.x, detail }
  return over.y > tolerance ? { el, axis: "y", by: over.y, detail } : null
}

export function measure(selector: string): Finding[] {
  const TOLERANCE = 1
  const hits: SpillHit[] = squeezedTitleHits(TOLERANCE)
  for (const el of document.querySelectorAll(selector)) {
    const hit = controlSpillHit(el, TOLERANCE)
    if (hit) hits.push(hit)
  }
  return hits
    .filter((h) => !hits.some((o) => o !== h && h.el.contains(o.el)))
    .map((h) => {
      h.el.setAttribute("data-ql-overflow", "")
      return {
        kind: "spill" as const,
        path: pathOf(h.el),
        text: textOf(h.el),
        by: Math.round(h.by),
        axis: h.axis,
        detail: h.detail,
      }
    })
}
