// What the open code hears from its window: Esc, where a marking ended, and how wide it is itself.

import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react"
import { SPLIT_KEY, typingOrChord } from "./workspace-model.ts"

/** Esc goes back to the page, unless it was meant for a menu over the code or the panel beside it. */
export function useEscapeClose(root: RefObject<HTMLElement | null>, onClose: () => void) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingOrChord(e) || e.key !== "Escape" || !(e.target instanceof Node)) return
      if (e.target !== document.body && !root.current?.contains(e.target)) return
      onClose()
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  })
}

export function usePointerPosition() {
  const pointer = useRef({ x: 0, y: 0 })
  useEffect(() => {
    const up = (event: PointerEvent) => {
      pointer.current = { x: event.clientX, y: event.clientY }
    }
    window.addEventListener("pointerup", up, true)
    return () => window.removeEventListener("pointerup", up, true)
  }, [])
  return pointer
}

/** Below this the old and the new side by side leave too few characters a line. */
const TWO_COLUMNS = 860

/** The column's own width decides: the tree, the task list and the panel take some of the window's. */
function useNarrow(column: RefObject<HTMLElement | null>): boolean {
  const [narrow, setNarrow] = useState(false)
  useLayoutEffect(() => {
    const el = column.current
    if (el === null || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() =>
      setNarrow(el.clientWidth > 0 && el.clientWidth < TWO_COLUMNS),
    )
    watch.observe(el)
    return () => watch.disconnect()
  }, [column])
  return narrow
}

type Layout = "split" | "unified"

function chosenLayout(): Layout | null {
  const kept = localStorage.getItem(SPLIT_KEY)
  return kept === "split" || kept === "unified" ? kept : null
}

/** Old and new beside each other or in one column: what the person chose, else what the width allows. */
export function useDiffLayout(column: RefObject<HTMLElement | null>) {
  const [chosen, setChosen] = useState(chosenLayout)
  const narrow = useNarrow(column)
  const choose = (split: boolean) => {
    const next = split ? "split" : "unified"
    setChosen(next)
    try {
      localStorage.setItem(SPLIT_KEY, next)
    } catch {
      // Without storage the layout is this session's.
    }
  }
  return { split: chosen === null ? !narrow : chosen === "split", fits: chosen === null, choose }
}

export type DiffLayout = ReturnType<typeof useDiffLayout>

const FILES_WIDTH_KEY = "qualitylayer-code-files-width"
const FILES_OPEN_KEY = "qualitylayer-code-files"
/** The column with the files folded away: room for the button that brings it back. */
export const FILES_RAIL_PX = 44

function keep(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key)
    else localStorage.setItem(key, value)
  } catch {
    // Without storage it is this session's.
  }
}

/** The column of the changed files: as wide as its names need until the person drags it, or folded away. */
export function useFilesColumn(needed: number) {
  const [chosen, setChosen] = useState(() => Number(localStorage.getItem(FILES_WIDTH_KEY)) || null)
  const [open, setOpen] = useState(() => localStorage.getItem(FILES_OPEN_KEY) !== "closed")
  return {
    open,
    show: (on: boolean) => {
      setOpen(on)
      keep(FILES_OPEN_KEY, on ? null : "closed")
    },
    width: chosen ?? needed,
    /** Nobody sized it: beside an open panel it gives up width first (workspace.css). */
    fits: open && chosen === null,
    /** For the grid: a width the person chose leaves the code its share of a narrow window. */
    css: !open ? `${FILES_RAIL_PX}px` : chosen === null ? `${needed}px` : `min(60%, ${chosen}px)`,
    resize: (width: number) => {
      const next = Math.round(Math.min(FILES_MAX_PX, Math.max(FILES_MIN_PX, width)))
      setChosen(next)
      keep(FILES_WIDTH_KEY, String(next))
    },
    reset: () => {
      setChosen(null)
      keep(FILES_WIDTH_KEY, null)
    },
  }
}
export const FILES_MIN_PX = 200
export const FILES_MAX_PX = 720
export type FilesColumn = ReturnType<typeof useFilesColumn>
