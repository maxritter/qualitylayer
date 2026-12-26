// The tools the person opens now and then (Memory, Compare, Copy): in the title row while it has room,
// behind one ⋯ where it has not. They are the same buttons in both places, so what one of them opened
// stays open; stage-frame.css says where they stand.

import { EllipsisIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"

/** Closes on a click elsewhere and on Escape, as the App's menus do. */
function useOutside(open: boolean, close: () => void) {
  const box = useRef<HTMLSpanElement | null>(null)
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !box.current?.contains(event.target)) latest.current()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") latest.current()
    }
    document.addEventListener("pointerdown", outside)
    document.addEventListener("keydown", onKey)
    return () => {
      document.removeEventListener("pointerdown", outside)
      document.removeEventListener("keydown", onKey)
    }
  }, [open])
  return box
}

export function RareTools({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false)
  const box = useOutside(open, () => setOpen(false))
  return (
    <span className="stage-rare" data-open={open || undefined} ref={box}>
      <button
        type="button"
        className="q-btn sm stage-more"
        aria-label="More tools"
        aria-expanded={open}
        title="More: Memory, Compare, Copy"
        data-testid="stage-more"
        onClick={() => setOpen((was) => !was)}
      >
        <EllipsisIcon className="size-3.5" aria-hidden="true" />
      </button>
      <span className="stage-rare-tools">{children}</span>
    </span>
  )
}
