// Moving a project by pointer or by key (⌥↑/⌥↓), for every list that shows the projects: the task
// list and the Artifacts list. A drag marks where the project lands, and the focus stays with the
// project that moved. Hidden projects keep their places in the full order.

import { type DragEvent, type KeyboardEvent, useEffect, useRef, useState } from "react"
import { handleProjectListKeyDown, type KeyedProject, toggleOf } from "./project-list-keys.ts"
import { droppedOrder, movedOrder } from "./project-model.ts"

type Args = {
  /** Every project in the person's order, hidden ones too. */
  full: string[]
  /** The projects this list shows and can move, in the order on screen. */
  shown: string[]
  /** Saves the new order of all projects. Absent: nothing moves. */
  onOrder?: (ids: string[]) => void
  /** A field in the list has the focus: hand it back to the project only once that is done. */
  waiting?: boolean
}

function carry(event: DragEvent, id: string): void {
  try {
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", id)
  } catch {
    // a drag without a data transfer still reorders: the list knows what is dragged
  }
}

function useRefocus(list: React.RefObject<HTMLElement | null>, waiting: boolean) {
  const next = useRef<string | null>(null)
  useEffect(() => {
    const id = next.current
    if (id === null || waiting) return
    next.current = null
    toggleOf(list.current, id)?.focus()
  })
  return (id: string) => {
    next.current = id
  }
}

/** What is dragged and what it is over; `onDrop` gets both once it lands. */
function useDrag(shown: readonly string[], onDrop: (id: string, onto: string) => void) {
  const [drag, setDrag] = useState<string | null>(null)
  const [over, setOver] = useState<string | null>(null)
  const clear = () => {
    setDrag(null)
    setOver(null)
  }
  const line = (id: string) => {
    if (drag === null || drag === id || over !== id) return null
    return shown.indexOf(drag) < shown.indexOf(id) ? "drop-after" : "drop-before"
  }
  const target = (id: string) => ({
    onDragOver: (event: DragEvent) => {
      if (drag === id) return
      event.preventDefault()
      setOver(id)
    },
    onDrop: (event: DragEvent) => {
      event.preventDefault()
      if (drag !== null) onDrop(drag, id)
      clear()
    },
  })
  const handle = (id: string) => ({
    draggable: true,
    onDragStart: (event: DragEvent) => {
      carry(event, id)
      setDrag(id)
      setOver(null)
    },
    onDragEnd: clear,
  })
  return {
    marks: (id: string) => [drag === id && "dragging", line(id)],
    target: (id: string): Partial<ReturnType<typeof target>> =>
      drag !== null && shown.includes(id) ? target(id) : {},
    handle: (id: string): Partial<ReturnType<typeof handle>> =>
      shown.length > 1 && shown.includes(id) ? handle(id) : {},
  }
}

export function useProjectOrder<List extends HTMLElement>({
  full,
  shown,
  onOrder,
  waiting = false,
}: Args) {
  const list = useRef<List | null>(null)
  const refocus = useRefocus(list, waiting)
  const place = (id: string, next: string[] | null) => {
    if (next === null || onOrder === undefined) return
    refocus(id)
    onOrder(next)
  }
  const move = (id: string, step: -1 | 1) => place(id, movedOrder(full, shown, id, step))
  const drag = useDrag(onOrder === undefined ? [] : shown, (id, onto) =>
    place(id, droppedOrder(full, shown, id, onto)),
  )
  const keys =
    (groups: readonly KeyedProject[], onToggleFold: (id: string) => void) =>
    (event: KeyboardEvent) =>
      handleProjectListKeyDown({
        event,
        list: list.current,
        groups,
        onMove: move,
        onToggleFold,
      })
  return {
    list,
    move,
    refocus,
    keys,
    /** The classes of a project's section while something is dragged. */
    marks: drag.marks,
    /** What a project's section takes: another project dropped on it. */
    target: drag.target,
    /** What a project's header takes: the drag starts there. */
    handle: drag.handle,
  }
}

export type ProjectOrder = ReturnType<typeof useProjectOrder>
export type DragHandle = ReturnType<ProjectOrder["handle"]>
