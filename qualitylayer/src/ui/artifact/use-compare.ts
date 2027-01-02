// Two versions beside each other: their pages, what differs, where it stands on both, and how scrolling the
// one moves the other.

import { type RefObject, useEffect, useMemo, useRef, useState } from "react"
import { pairSections } from "../../core/artifact/version-changes.ts"
import type { ArtifactLayout } from "./ArtifactPageFrame.tsx"
import type { ArtifactViewer } from "./use-artifact-viewer.ts"
import type { Comparing } from "./use-versions.ts"
import { scaleOf, usePageOf } from "./VersionStage.tsx"
import { across, type Box, boxesOf, type Mark, marksOf, type Side } from "./version-places.ts"

/** A page of its own for each side: a desktop page narrower than this folds into another layout. */
const HALF = 1120
/** Where the eye reads, below the top of the page: on the slider lower, so the pictures meet. */
const READING = { side: 72, slider: 240 }

type Panes = Record<Side, RefObject<HTMLElement | null>>
type Places = Record<Side, readonly (Box | undefined)[]>

const padOf = (pane: HTMLElement) => pane.querySelector<HTMLElement>(".dg-stage")?.offsetTop ?? 0

/** Ties the two panes: where one is scrolled, the other shows the same section. */
function useTied(panes: Panes, places: Places | null, scale: number, line: number) {
  const now = useRef({ places, scale, line })
  now.current = { places, scale, line }
  const due = useRef<Partial<Record<Side, number>>>({})
  const follow = useRef((side: Side) => {
    const [one, two] = [panes[side].current, panes[side === "from" ? "to" : "from"].current]
    const { places: known, scale: k, line: eye } = now.current
    const other = side === "from" ? "to" : "from"
    if (!one || !two || !known) return
    if (Math.abs(one.scrollTop - (due.current[side] ?? -99)) < 1.5) {
      delete due.current[side]
      return
    }
    const pad = padOf(one)
    // The top of both pages is the top: the reading line sinks in with the first lines scrolled.
    const reading = Math.min(eye, one.scrollTop)
    const y = (one.scrollTop - pad + reading) / k
    const top = Math.max(0, Math.round(across(known[side], known[other], y) * k + pad - reading))
    if (Math.abs(two.scrollTop - top) < 1) return
    two.scrollTop = top
    due.current[other] = two.scrollTop
  }).current
  return follow
}

/** The change under the eye: the last one that begins above the reading line. */
function nearest(marks: readonly Mark[], y: number) {
  const above = marks.filter((mark) => mark.y <= y)
  return (above.at(-1) ?? marks[0])?.at ?? 0
}

const NO_MARKS: Record<Side, Mark[]> = { from: [], to: [] }
type Layouts = Partial<Record<Side, ArtifactLayout>>

/** How wide both pages are drawn, and how large. */
function useSize(view: ArtifactViewer["view"], look: Comparing["look"], room: number, at: Layouts) {
  const beside = look === "side"
  const base = beside && view.viewport === "desktop" ? HALF : view.width
  const width = Math.max(base, at.from?.width ?? 0, at.to?.width ?? 0)
  return { width, scale: scaleOf(view, room && (beside ? room / 2 - 44 : room - 62), width) }
}

function usePairs(viewer: ArtifactViewer, from: number, to: number) {
  const pages = { from: usePageOf(viewer, from), to: usePageOf(viewer, to) }
  const [before, after] = [pages.from.data, pages.to.data]
  const read = before !== null && after !== null
  const pairs = useMemo(() => (read ? pairSections(before, after) : []), [read, before, after])
  return { pages, pairs, read }
}

/** Where the sections stand on both pages, once both are drawn, and the frames around what differs. */
function usePlaces(pairs: ReturnType<typeof pairSections>, layouts: Layouts) {
  const places = useMemo(() => {
    const { from: a, to: b } = layouts
    return a && b ? { from: boxesOf(pairs, "from", a), to: boxesOf(pairs, "to", b) } : null
  }, [pairs, layouts])
  const marks = places
    ? { from: marksOf(pairs, "from", places.from), to: marksOf(pairs, "to", places.to) }
    : NO_MARKS
  return { places, marks }
}

/** Above the change, so its heading is in view. */
const topOf = (mark: Mark, index: number, pane: HTMLElement, scale: number) =>
  index === 0 ? 0 : mark.y * scale + padOf(pane) - READING.side + 24
const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches

export function useCompare(viewer: ArtifactViewer, room: number) {
  const { from, to, look }: Comparing = viewer.versions.comparing ?? {
    from: 0,
    to: 0,
    look: "side",
  }
  const { pages, pairs, read } = usePairs(viewer, from, to)
  const [layouts, setLayouts] = useState<Layouts>({})
  const [at, setAt] = useState(0)
  const panes: Panes = { from: useRef<HTMLElement>(null), to: useRef<HTMLElement>(null) }
  const changes = pairs.filter(({ changed }) => changed)
  const { width, scale } = useSize(viewer.view, look, room, layouts)
  const { places, marks } = usePlaces(pairs, layouts)
  const follow = useTied(panes, places, scale, READING[look])
  const going = useRef(0)
  const go = (index: number, smooth = true) => {
    const side = changes[index]?.to ? "to" : "from"
    const mark = marks[side].find((each) => each.at === index)
    const pane = panes[side].current
    setAt(index)
    if (!mark || !pane) return
    const soft = smooth && !calm()
    going.current = performance.now() + (soft ? 900 : 150)
    const top = topOf(mark, index, pane, scale)
    pane.scrollTo({ top, behavior: soft ? "smooth" : "instant" })
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: another pair begins at its first change
  useEffect(() => setAt(0), [from, to])
  // biome-ignore lint/correctness/useExhaustiveDependencies: the other look opens at the change the reader is at
  useEffect(() => {
    if (places && at > 0) go(at, false)
  }, [look, places !== null])
  return {
    ...{ from, to, look, pages, panes, layouts, width, scale, marks, changes, at, go },
    same: read && changes.length === 0,
    onLayout: (side: Side, layout: ArtifactLayout) =>
      setLayouts((was) => ({ ...was, [side]: layout })),
    onScroll: (side: Side) => {
      follow(side)
      const pane = panes[side].current
      if (!pane || performance.now() < going.current) return
      setAt(nearest(marks[side], (pane.scrollTop - padOf(pane) + READING.side + 40) / scale))
    },
  }
}
export type Compare = ReturnType<typeof useCompare>
