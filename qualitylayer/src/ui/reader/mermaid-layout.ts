import { useCallback, useRef } from "react"
import { find } from "./diagram-pins.ts"
import type { DiagramPin } from "./MermaidBlock.tsx"

export type Placed = { target: string; left: number; top: number }

/** The smallest a diagram is drawn in its column: normal 4–6 node diagrams fit cleanly; genuinely huge ones scroll. */
const MIN_SCALE = 0.62
/** The tallest a thumbnail's frame grows (the corner label above the drawing and its padding included). */
const THUMB_MAX_HEIGHT = 240

/** Where each pin sits: the top right corner of the element it names, in the wrapper's own coordinates. */
export function placePins(wrap: HTMLElement, pins: DiagramPin[]): Placed[] {
  const origin = wrap.getBoundingClientRect()
  const placed: Placed[] = []
  for (const pin of pins) {
    const el = find(wrap, pin.target)
    if (el === null) continue
    const box = el.getBoundingClientRect()
    placed.push({
      target: pin.target,
      left: box.right - origin.left - 9,
      top: box.top - origin.top - 9,
    })
  }
  return placed
}

export function fitToDrawing(svg: SVGSVGElement): number | null {
  let box: DOMRect
  try {
    box = svg.getBBox()
  } catch {
    return null
  }
  if (box.width === 0 || box.height === 0) return null
  const pad = 12
  svg.setAttribute(
    "viewBox",
    `${box.x - pad} ${box.y - pad} ${box.width + pad * 2} ${box.height + pad * 2}`,
  )
  const width = Math.ceil(box.width + pad * 2)
  svg.setAttribute("width", String(width))
  svg.setAttribute("height", String(Math.ceil(box.height + pad * 2)))
  svg.style.maxWidth = "none"
  return width
}

export function sizeThumbnail(body: HTMLElement, svg: SVGSVGElement, width: number): void {
  const height = Number(svg.getAttribute("height"))
  svg.style.maxWidth = ""
  svg.style.setProperty("--nat-w", String(width))
  svg.style.setProperty("--nat-h", String(height))
  const style = getComputedStyle(body)
  const room =
    body.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight)
  const tall =
    THUMB_MAX_HEIGHT - Number.parseFloat(style.paddingTop) - Number.parseFloat(style.paddingBottom)
  if (!(room > 0) || !(height > 0)) return
  const scale = Math.min(1, room / width, tall / height)
  svg.style.width = `${Math.round(width * scale)}px`
  svg.style.height = `${Math.round(height * scale)}px`
}

export function updateDiagramOverflow(body: HTMLDivElement | null) {
  if (body === null) return
  const remaining = body.scrollWidth - body.clientWidth - body.scrollLeft
  body.dataset.more = remaining > 4 ? "right" : ""
}

function fitReaderDrawing(body: HTMLDivElement, svg: SVGSVGElement, width: number): void {
  const room = body.clientWidth - 36
  if (room <= 0 || width <= room) return
  svg.setAttribute("width", String(Math.max(room, Math.ceil(width * MIN_SCALE))))
  svg.removeAttribute("height")
}

function applyFitOnce(body: HTMLDivElement, svg: SVGSVGElement, onLayout?: () => void): void {
  const width = fitToDrawing(svg)
  if (width === null) return
  if (body.closest('[data-enlarge="true"]')) {
    sizeThumbnail(body, svg, width)
    onLayout?.()
    return
  }
  fitReaderDrawing(body, svg, width)
  updateDiagramOverflow(body)
  onLayout?.()
}

export function fitDiagram(body: HTMLDivElement | null, onLayout?: () => void): () => void {
  const svg = body?.querySelector("svg")
  if (!body || !svg || typeof svg.getBBox !== "function") return () => {}
  const fit = () => applyFitOnce(body, svg, onLayout)
  const more = () => updateDiagramOverflow(body)
  body.addEventListener("scroll", more, { passive: true })
  fit()
  void document.fonts?.ready.then(fit)
  let watch: ResizeObserver | null = null
  if (typeof ResizeObserver !== "undefined") {
    let last = body.clientWidth
    watch = new ResizeObserver(() => {
      if (body.clientWidth === last) return
      last = body.clientWidth
      fit()
    })
    watch.observe(body)
  }
  return () => {
    watch?.disconnect()
    body.removeEventListener("scroll", more)
  }
}

export function useFittedDiagram(fit: (el: HTMLDivElement) => () => void) {
  const stop = useRef<() => void>(() => {})
  return useCallback(
    (el: HTMLDivElement | null) => {
      stop.current()
      stop.current = el === null ? () => {} : fit(el)
    },
    [fit],
  )
}

export function measureDrawing(layer: HTMLElement): { width: number; height: number } | null {
  const svg = layer.querySelector("svg")
  if (svg === null) return null
  const width = fitToDrawing(svg)
  const height = Number(svg.getAttribute("height"))
  if (width !== null && height > 0) return { width, height }
  const [, , boxWidth, boxHeight] = (svg.getAttribute("viewBox") ?? "").split(/[\s,]+/).map(Number)
  if (boxWidth !== undefined && boxHeight !== undefined && boxWidth > 0 && boxHeight > 0)
    return { width: boxWidth, height: boxHeight }
  return null
}
