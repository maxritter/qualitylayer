import { useEffect, useState } from "react"

/**
 * Whether a part of the sidebar has come on screen: a Files tab nobody opened reads no pictures. Once
 * seen it stays seen, so scrolling never empties it. Without a way to tell, it counts as seen. The
 * part may be drawn later than its component: `ref` goes on it, whenever that is.
 */
export function useSeenOnScreen(): { ref: (part: Element | null) => void; seen: boolean } {
  const [part, ref] = useState<Element | null>(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === "undefined")
  useEffect(() => {
    if (seen || part === null) return
    const watch = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
    })
    watch.observe(part)
    return () => watch.disconnect()
  }, [part, seen])
  return { ref, seen }
}
