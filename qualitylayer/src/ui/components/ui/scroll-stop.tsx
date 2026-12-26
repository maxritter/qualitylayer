// A box that scrolls is a stop for the keyboard, one that shows everything is not. Browsers differ
// (WebKit, which the App runs in, never focuses a scroller by itself), so the box's real size decides.

import { type ReactNode, type RefCallback, type RefObject, useCallback } from "react"

const scrollable = (overflow: string) => overflow === "auto" || overflow === "scroll"

/** Whether a person can scroll the box now. Sizes are rounded, so a single pixel is no overflow. */
function scrolls(box: HTMLElement): boolean {
  const { overflowX, overflowY } = getComputedStyle(box)
  return (
    (scrollable(overflowX) && box.scrollWidth - box.clientWidth > 1) ||
    (scrollable(overflowY) && box.scrollHeight - box.clientHeight > 1)
  )
}

/** Calls `measure` when the box changes size, or what stands directly in it changes. */
function watchContent(box: HTMLElement, measure: () => void): () => void {
  if (typeof ResizeObserver === "undefined") return () => {}
  const sizes = new ResizeObserver(measure)
  const content = new MutationObserver((changes) => {
    for (const { addedNodes, removedNodes } of changes) {
      for (const node of removedNodes) if (node instanceof Element) sizes.unobserve(node)
      for (const node of addedNodes) watch(node)
    }
    // Text, and what is gone, have no size to report: the box reports its own again.
    sizes.unobserve(box)
    sizes.observe(box)
  })
  const watch = (node: Node) => {
    if (node instanceof Element) sizes.observe(node)
    else content.observe(node, { characterData: true })
  }
  sizes.observe(box)
  content.observe(box, { childList: true })
  for (const node of box.childNodes) watch(node)
  return () => {
    sizes.disconnect()
    content.disconnect()
  }
}

/**
 * The `ref` of a scrollable box: a Tab reaches it exactly while it scrolls. Otherwise only a click or
 * a jump focuses it, so its keys (copy in a terminal) work and it never drops the focus it holds. The
 * box brings its own name (`aria-label` on a section), or takes `name` while it is a stop.
 */
export function scrollStop(box: HTMLElement, name?: string): () => void {
  let stop: boolean | undefined
  const measure = () => {
    const next = scrolls(box)
    if (next === stop) return
    stop = next
    box.tabIndex = stop ? 0 : -1
    if (name === undefined) return
    if (stop) {
      box.setAttribute("role", "group")
      box.setAttribute("aria-label", name)
    } else {
      box.removeAttribute("role")
      box.removeAttribute("aria-label")
    }
  }
  // Known at once, so a dialog that opens on the box can focus it; later reports follow a layout.
  measure()
  return watchContent(box, measure)
}

/** {@link scrollStop} for a box whose element is also kept in `ref`. */
export function useScrollStop<T extends HTMLElement>(ref: RefObject<T | null>): RefCallback<T> {
  return useCallback(
    (box: T) => {
      ref.current = box
      const leave = scrollStop(box)
      return () => {
        leave()
        ref.current = null
      }
    },
    [ref],
  )
}

/** Code or output in a box with a largest size: `name` says what it is while a Tab reaches it. */
export function ScrollPre({
  name,
  className,
  children,
}: {
  name: string
  className?: string
  children: ReactNode
}) {
  const stop = useCallback((box: HTMLPreElement) => scrollStop(box, name), [name])
  return (
    <pre ref={stop} className={className}>
      {children}
    </pre>
  )
}
