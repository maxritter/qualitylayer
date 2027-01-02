// Text that stops after two lines where the style says so (implement.css); a click, Enter or Space shows
// all of it, and the same again the two lines.

import { type KeyboardEvent, type ReactNode, useLayoutEffect, useRef, useState } from "react"

export function Clamped({ children }: { children: ReactNode }) {
  const text = useRef<HTMLSpanElement>(null)
  const [cut, setCut] = useState(false)
  const [all, setAll] = useState(false)
  useLayoutEffect(() => {
    const element = text.current
    if (element === null || all) return
    const measure = () => setCut(element.scrollHeight > element.clientHeight + 1)
    measure()
    const width = new ResizeObserver(measure)
    width.observe(element)
    return () => width.disconnect()
  }, [all])
  const toggle = () => setAll((on) => !on)
  const press = (event: KeyboardEvent) => {
    if (event.key !== "Enter" && event.key !== " ") return
    event.preventDefault()
    toggle()
  }
  const opens = cut
    ? { role: "button", tabIndex: 0, "aria-expanded": all, onClick: toggle, onKeyDown: press }
    : {}
  return (
    <span ref={text} className="bp-clamp" data-all={all || undefined} {...opens}>
      {children}
    </span>
  )
}
