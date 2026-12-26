// The canvas the quick field stays inside on an artifact (QuickAskParts.tsx re-exports it).

import type { QuickAskMark, ScreenBox } from "./store.ts"

/** A layer's field (the preview dialog) stays in that layer's canvas, never the page's under it. */
function inLayer(element: Element, surface: string | undefined) {
  const value = element.getAttribute("data-quick-ask-bounds")
  return surface ? value === surface : value === "" || value === "true"
}

function holds(element: Element, { x, y }: { x: number; y: number }) {
  const rect = element.getBoundingClientRect()
  return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
}

/**
 * The canvas an artifact's places sit in: the field stays inside it, off the App's header, and off the
 * States strip at its top and the Annotate hint at its bottom while they show.
 */
export function boundsOf(
  mark: Pick<QuickAskMark, "kind" | "at" | "avoid" | "surface">,
): ScreenBox | undefined {
  if (mark.kind !== "artifact") return undefined
  const canvases = [...document.querySelectorAll("[data-quick-ask-bounds]")].filter(
    (element) => inLayer(element, mark.surface) && element.getBoundingClientRect().height > 0,
  )
  // The canvas holding a place (the newest first; an older one may have scrolled out), else the only one.
  const points = [...(mark.avoid ?? [])]
    .reverse()
    .map((box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 }))
    .concat({ x: mark.at.x, y: mark.at.y - 1 })
  const canvas =
    points.map((point) => canvases.find((element) => holds(element, point))).find(Boolean) ??
    (canvases.length === 1 ? canvases[0] : undefined)
  if (!canvas) return undefined
  const rect = canvas.getBoundingClientRect()
  const { top, bottom } = clearOfBars(canvas, rect)
  return { x: rect.left, y: top, width: rect.width, height: Math.max(0, bottom - top) }
}

/** The canvas's top and bottom off the States strip and the Annotate hint while they show. */
function clearOfBars(canvas: Element, rect: DOMRect) {
  let top = rect.top
  let bottom = rect.bottom
  // The Feedback hint sits beside the canvas, over its top or (with a States strip) its bottom edge.
  const around = canvas.parentElement ?? canvas
  for (const bar of around.querySelectorAll(".dg-states, .dg-mark-hint")) {
    const box = bar.getBoundingClientRect()
    if (!box.height || box.bottom <= top || box.top >= bottom) continue
    if (box.top - rect.top < rect.height / 3) top = Math.max(top, box.bottom)
    else if (rect.bottom - box.bottom < rect.height / 3) bottom = Math.min(bottom, box.top)
  }
  return { top, bottom }
}
