// Shared deterministic helpers for left-to-right slice dependency graphs on Implement and Verify.
// Computes upstream/downstream lineage and draws crisp SVG Bezier connectors between measured
// `[data-graph-node="<n>"]` cards inside a scrollable graph canvas.

import { type RefObject, useEffect, useState } from "react"

export type GraphEdge = { from: number; to: number }

type EdgePath = { key: string; d: string; from: number; to: number }

/** Remove inline markdown code backticks so plain-text summaries read cleanly. */
export function stripInlineCode(text: string): string {
  return text.replace(/`([^`]+)`/g, "$1")
}

/** Compact Done means badge text (caps long point lists like 10+ points on large builds). */
export function provesLabel(points: readonly number[]): { label: string; title: string } {
  const full = points.join(", ")
  if (points.length <= 3) return { label: `Proves ${full}`, title: `Proves points ${full}` }
  const shown = points.slice(0, 2).join(", ")
  return {
    label: `Proves ${shown} +${points.length - 2}`,
    title: `Proves points ${full}`,
  }
}

/** All directed dependency edges (`parent -> child`) present in a slice list. */
export function dependencyEdgesOf(
  slices: readonly { n: number; dependsOn?: readonly number[] }[],
): GraphEdge[] {
  const known = new Set(slices.map((s) => s.n))
  const edges: GraphEdge[] = []
  for (const slice of slices) {
    for (const parent of slice.dependsOn ?? []) {
      if (known.has(parent) && parent !== slice.n) edges.push({ from: parent, to: slice.n })
    }
  }
  return edges
}

/** Upstream ancestors and downstream dependents of `focus` (including `focus` itself). */
export function lineageOf(
  edges: readonly GraphEdge[],
  focus: number | null,
): { upstream: Set<number>; downstream: Set<number>; related: Set<number> } {
  const upstream = new Set<number>()
  const downstream = new Set<number>()
  const related = new Set<number>()
  if (focus === null) return { upstream, downstream, related }
  related.add(focus)

  const parents = new Map<number, number[]>()
  const children = new Map<number, number[]>()
  for (const edge of edges) {
    const p = parents.get(edge.to) ?? []
    p.push(edge.from)
    parents.set(edge.to, p)
    const c = children.get(edge.from) ?? []
    c.push(edge.to)
    children.set(edge.from, c)
  }

  const walk = (start: number, nextOf: Map<number, number[]>, target: Set<number>) => {
    const stack = [...(nextOf.get(start) ?? [])]
    while (stack.length > 0) {
      const curr = stack.pop()
      if (curr === undefined || target.has(curr) || curr === start) continue
      target.add(curr)
      related.add(curr)
      for (const nxt of nextOf.get(curr) ?? []) stack.push(nxt)
    }
  }
  walk(focus, parents, upstream)
  walk(focus, children, downstream)
  return { upstream, downstream, related }
}

function measureEdges(
  canvas: HTMLElement,
  edges: readonly GraphEdge[],
): { width: number; height: number; paths: EdgePath[] } {
  const base = canvas.getBoundingClientRect()
  const scaleX = canvas.offsetWidth > 0 && base.width > 0 ? base.width / canvas.offsetWidth : 1
  const scaleY = canvas.offsetHeight > 0 && base.height > 0 ? base.height / canvas.offsetHeight : 1
  const nodes = new Map<number, DOMRect>()
  for (const el of canvas.querySelectorAll<HTMLElement>("[data-graph-node]")) {
    const n = Number(el.dataset.graphNode)
    if (Number.isFinite(n)) nodes.set(n, el.getBoundingClientRect())
  }
  const paths: EdgePath[] = []
  for (const edge of edges) {
    const fromRect = nodes.get(edge.from)
    const toRect = nodes.get(edge.to)
    if (!fromRect || !toRect) continue
    const x1 = (fromRect.right - base.left) / scaleX
    const y1 = (fromRect.top + fromRect.height / 2 - base.top) / scaleY
    const x2 = (toRect.left - base.left) / scaleX
    const y2 = (toRect.top + toRect.height / 2 - base.top) / scaleY
    const bend = Math.max(18, Math.abs(x2 - x1) * 0.48)
    const d = `M ${x1.toFixed(1)} ${y1.toFixed(1)} C ${(x1 + bend).toFixed(1)} ${y1.toFixed(1)}, ${(x2 - bend).toFixed(1)} ${y2.toFixed(1)}, ${x2.toFixed(1)} ${y2.toFixed(1)}`
    paths.push({ key: `${edge.from}->${edge.to}`, d, from: edge.from, to: edge.to })
  }
  return {
    width: canvas.offsetWidth || canvas.scrollWidth,
    height: canvas.offsetHeight || canvas.scrollHeight,
    paths,
  }
}

function observeCanvasResize(el: HTMLElement, update: () => void): () => void {
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(update) : 0
  const cancelRaf = () => {
    if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf)
  }
  if (typeof ResizeObserver === "undefined") return cancelRaf
  const ro = new ResizeObserver(update)
  ro.observe(el)
  return () => {
    cancelRaf()
    ro.disconnect()
  }
}

const edgeClassName = (active: boolean, hasFocus: boolean) =>
  active ? "ql-graph-edge active" : hasFocus ? "ql-graph-edge dim" : "ql-graph-edge"

/** SVG Bezier connector layer placed behind wave columns inside a positioned graph canvas. */
export function GraphEdges({
  canvasRef,
  edges,
  related,
  hasFocus,
}: {
  canvasRef: RefObject<HTMLDivElement | null>
  edges: readonly GraphEdge[]
  related: ReadonlySet<number>
  hasFocus: boolean
}) {
  const [box, setBox] = useState<{ width: number; height: number; paths: EdgePath[] }>({
    width: 0,
    height: 0,
    paths: [],
  })

  useEffect(() => {
    const el = canvasRef.current
    if (!el || edges.length === 0) {
      setBox({ width: 0, height: 0, paths: [] })
      return
    }
    const update = () => setBox(measureEdges(el, edges))
    update()
    return observeCanvasResize(el, update)
  }, [canvasRef, edges])

  if (box.paths.length === 0) return null

  return (
    <svg
      className="ql-graph-svg"
      width={box.width}
      height={box.height}
      aria-hidden="true"
      focusable="false"
    >
      {box.paths.map((path) => {
        const active = hasFocus && related.has(path.from) && related.has(path.to)
        return <path key={path.key} d={path.d} className={edgeClassName(active, hasFocus)} />
      })}
    </svg>
  )
}
