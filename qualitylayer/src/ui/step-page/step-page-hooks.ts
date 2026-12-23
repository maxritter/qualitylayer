import { type RefObject, useEffect } from "react"
import { passageSection, selectedContextPassage } from "../reader/selected-passage.ts"
import type { StepLive } from "./live.ts"

function selectionMarkPayload(root: HTMLElement | null) {
  const picked = window.getSelection()
  const text = picked?.toString().replace(/\s+/g, " ").trim() ?? ""
  if (picked === null || picked.rangeCount === 0 || text.length < 3) return null
  const range = picked.getRangeAt(0)
  if (root?.contains(range.commonAncestorContainer) !== true) return null
  const node = range.commonAncestorContainer
  const element = node instanceof Element ? node : node.parentElement
  const section = element ? passageSection(element) : undefined
  const passage = selectedContextPassage(picked) ?? {
    quote: text,
    before: "",
    after: "",
    ...(section ? { section } : {}),
  }
  const boxes = Array.from(range.getClientRects())
    .filter((box) => box.width > 1)
    .map((box) => ({ x: box.left, y: box.top, width: box.width, height: box.height }))
  return boxes.length ? { passage, boxes } : null
}

/** A selection in the page is a mark, as in the reader: the quick field opens under it. */
export function useSelectionMark(root: RefObject<HTMLElement | null>, live: StepLive | undefined) {
  const mark = live?.mark
  const source = live?.markSource
  useEffect(() => {
    if (mark === undefined || source === undefined) return
    const up = (event: Event) => {
      if (event instanceof KeyboardEvent && event.key !== "Shift") return
      const found = selectionMarkPayload(root.current)
      if (found !== null) mark({ ...found, source })
    }
    document.addEventListener("mouseup", up)
    document.addEventListener("keyup", up)
    return () => {
      document.removeEventListener("mouseup", up)
      document.removeEventListener("keyup", up)
    }
  }, [mark, source, root])
}
