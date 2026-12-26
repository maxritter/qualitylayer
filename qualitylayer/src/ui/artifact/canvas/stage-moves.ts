// Moving things on the canvas: a view by its grip or the arrow keys, the canvas itself by dragging it.

import { type KeyboardEvent, type PointerEvent, useState } from "react"
import type { CanvasOperation, Placement } from "../../../core/artifact/canvas-types.ts"

export type SceneDrag = { ids: string[]; dx: number; dy: number }
type Moves = { selected: string[]; send: (op: CanvasOperation) => void }

const ARROWS: Record<string, { x: number; y: number }> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
}

/** The views a move takes along: the whole selection when the view is in it. */
const movedWith = (selected: string[], f: Placement) =>
  selected.includes(f.id) ? selected : [f.id]

const within = (least: number, most: number, value: number) =>
  Math.max(least, Math.min(most, value))

/** Arrow keys move a view, with Option they resize it, with Shift in larger steps. */
export function moveByKey(
  e: KeyboardEvent<HTMLButtonElement>,
  f: Placement,
  { selected, send }: Moves,
) {
  const arrow = ARROWS[e.key]
  if (!arrow) return
  e.preventDefault()
  const step = e.shiftKey ? 40 : 8
  const dx = arrow.x * step
  const dy = arrow.y * step
  if (e.altKey)
    send({
      kind: "resize",
      frame: f.id,
      width: within(240, 4000, f.width + dx),
      height: within(100, 8000, f.height + dy),
    })
  else send({ kind: "move", frames: movedWith(selected, f), dx, dy })
}

/** Dragging a view by its grip, on the canvas' 8 px grid; it is saved when the pointer lets go. */
export function useSceneDrag({ selected, send, scale }: Moves & { scale: number }) {
  const [drag, setDrag] = useState<SceneDrag | null>(null)
  const begin = (e: PointerEvent<HTMLButtonElement>, f: Placement) => {
    if (e.button !== 0) return
    const handle = e.currentTarget
    handle.setPointerCapture(e.pointerId)
    const ids = movedWith(selected, f)
    const x = e.clientX,
      y = e.clientY
    const delta = (event: globalThis.PointerEvent) => ({
      ids,
      dx: Math.round((event.clientX - x) / scale / 8) * 8,
      dy: Math.round((event.clientY - y) / scale / 8) * 8,
    })
    const finish = () => {
      handle.onpointermove = handle.onpointerup = handle.onpointercancel = null
      setDrag(null)
    }
    handle.onpointermove = (event) => setDrag(delta(event))
    handle.onpointercancel = finish
    handle.onpointerup = (event) => {
      const change = delta(event)
      finish()
      if (change.dx || change.dy) send({ kind: "move", frames: ids, dx: change.dx, dy: change.dy })
    }
  }
  return { drag, begin }
}

/** Dragging the canvas where it is empty scrolls it. */
export function pan(e: PointerEvent<HTMLDivElement>, onPan: () => void) {
  if (e.target !== e.currentTarget) return
  onPan()
  const el = e.currentTarget
  el.setPointerCapture(e.pointerId)
  el.onpointermove = (t) => {
    el.scrollLeft -= t.movementX
    el.scrollTop -= t.movementY
  }
  el.onlostpointercapture = () => {
    el.onpointermove = null
  }
}
