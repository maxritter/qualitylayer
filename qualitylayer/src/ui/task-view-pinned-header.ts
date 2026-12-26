import { useEffect, useState } from "react"

/**
 * The header pins to one line once the page is scrolled down, and opens again on the way up. A
 * page too short to scroll far never pins; the moment after a change is not a scroll of its own.
 */
export function usePinnedHeader(scroller: HTMLElement | null): boolean {
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    if (scroller === null) return
    let last = scroller.scrollTop
    let settled = 0
    let was = false
    const onScroll = () => {
      const top = scroller.scrollTop
      const room = scroller.scrollHeight - scroller.clientHeight
      const now = performance.now()
      const moved = top - last
      last = top
      // The header's own change moves the page a little: not a scroll of the person's.
      if (now < settled && top >= 24 && room >= 160) return
      let next = was
      if (top < 24 || room < 160) next = false
      else if (moved > 4) next = true
      else if (moved < -4) next = false
      if (next === was) return
      was = next
      settled = now + 250
      setPinned(next)
    }
    scroller.addEventListener("scroll", onScroll, { passive: true })
    return () => scroller.removeEventListener("scroll", onScroll)
  }, [scroller])
  return pinned
}
