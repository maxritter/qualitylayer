import { type RefObject, useLayoutEffect, useRef } from "react"

type Measured = RefObject<HTMLElement | null>

/** Measures on every draw, once the fonts are there, and whenever the width of either one changes. */
export function useMeasured(element: Measured, beside: Measured | null, measure: () => void) {
  const latest = useRef(measure)
  useLayoutEffect(() => {
    latest.current = measure
    measure()
  })
  useLayoutEffect(() => {
    let live = true
    const again = () => {
      if (live) latest.current()
    }
    void document.fonts?.ready.then(again)
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(again)
    for (const each of [element.current, beside?.current]) if (each) watch?.observe(each)
    return () => {
      live = false
      watch?.disconnect()
    }
  }, [element, beside])
}

/** The widths of what a hidden ruler holds, in its order. */
export const widthsIn = (ruler: HTMLElement | null): number[] =>
  [...(ruler?.children ?? [])].map((child) => (child as HTMLElement).offsetWidth)
