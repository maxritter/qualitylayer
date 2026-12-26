// What is selected on the canvas: views, one of them active, and an element in it.

import { useEffect, useRef, useState } from "react"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"
import { type CanvasView, openingFrame } from "./canvas-view.ts"

export type CanvasSelection = ReturnType<typeof useCanvasSelection>

/** The view selected last in this tab. */
function remembered(key: string) {
  try {
    return window.sessionStorage.getItem(key) ?? "main"
  } catch {
    return "main"
  }
}

function remember(key: string, frame: string) {
  try {
    window.sessionStorage.setItem(key, frame)
  } catch {}
}

/** Shift adds a view in front of the selection or takes it out; the last one stays. */
function toggled(selected: string[], id: string) {
  const others = selected.filter((k) => k !== id)
  return selected.includes(id) && selected.length > 1 ? others : [id, ...others]
}

/** `memory` names the canvas in this tab's memory. */
export function useCanvasSelection(
  doc: CanvasDocument | undefined,
  view: CanvasView,
  memory: string,
) {
  const [selected, setSelected] = useState(() => [remembered(memory)])
  /** A part or state opened from the map: a view that has no place on the canvas. */
  const [focus, setFocus] = useState<Placement>()
  const [element, setElement] = useState<string>()
  const active = focus ?? doc?.frames.find((f) => f.id === selected[0]) ?? doc?.frames[0]
  const opening = useRef(true)
  // Only the first opening follows Focus's state.
  useEffect(() => {
    if (!doc || !opening.current) return
    opening.current = false
    setSelected(([last = "main"]) => [openingFrame(doc, view, last)])
  }, [doc, view])
  const select = (frame: Placement, multi = false) => {
    setFocus(undefined)
    setElement(undefined)
    setSelected((prev) => (multi ? toggled(prev, frame.id) : [frame.id]))
    remember(memory, frame.id)
  }
  return { selected, focus, setFocus, element, setElement, active, select }
}
