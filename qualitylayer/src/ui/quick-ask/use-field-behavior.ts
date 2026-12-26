// How the quick message field behaves on the page: its height, its focus, Escape, Enter and dropped files.

import {
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { QuickAskMark } from "./store.ts"

/** An open menu, list or dialog. The one the field itself is drawn in does not count. */
const OPEN_POPUPS =
  '.q-start-menu, :is([role="menu"], [role="listbox"], [role="dialog"])[data-open]'
const otherPopupOpen = (field: Element | null) =>
  [...document.querySelectorAll(OPEN_POPUPS)].some((popup) => !popup.contains(field))

export function useEscapeClose(field: RefObject<HTMLElement | null>, close: () => void) {
  const latest = useRef(close)
  latest.current = close
  useEffect(() => {
    const esc = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      // What opened over the field closes first; the field stays.
      if (otherPopupOpen(field.current)) return
      event.preventDefault()
      event.stopPropagation()
      latest.current()
    }
    document.addEventListener("keydown", esc, true)
    return () => document.removeEventListener("keydown", esc, true)
  }, [field])
}

export function useFieldAutosize(args: {
  field: RefObject<HTMLTextAreaElement | null>
  pop: RefObject<HTMLDivElement | null>
  text: string
  setHeight: (height: number) => void
}) {
  const { field, pop, text, setHeight } = args
  // The field grows with the words, up to six lines; then it scrolls.
  // biome-ignore lint/correctness/useExhaustiveDependencies: measured again for each change of the words
  useLayoutEffect(() => {
    const el = field.current
    if (!el) return
    el.style.height = "auto"
    el.style.height = `${Math.min(el.scrollHeight + 2, 132)}px`
  }, [text])
  // Its whole height (places, files, a problem, the words) decides whether it fits below the places.
  useLayoutEffect(() => {
    const el = pop.current
    if (!el) return
    setHeight(el.offsetHeight || 200)
    if (typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(() => setHeight(el.offsetHeight || 200))
    watch.observe(el)
    return () => watch.disconnect()
  }, [pop, setHeight])
}

export function useFileDrop(
  pop: RefObject<HTMLDivElement | null>,
  add: (files: readonly File[]) => void,
) {
  const [over, setOver] = useState(false)
  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!Array.from(event.dataTransfer.types).includes("Files")) return
    event.preventDefault()
    setOver(true)
  }
  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!pop.current?.contains(event.relatedTarget as Node | null)) setOver(false)
  }
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setOver(false)
    add(Array.from(event.dataTransfer.files))
  }
  return { over, onDragOver, onDragLeave, onDrop }
}

export function submitOnEnter(
  event: ReactKeyboardEvent<HTMLTextAreaElement>,
  send: () => Promise<void>,
) {
  if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return
  event.preventDefault()
  if (!event.repeat) void send()
}

/** Focus enters the field as it opens and goes back to where it came from as it closes. */
export function useFieldFocus(field: RefObject<HTMLTextAreaElement | null>, mark: QuickAskMark) {
  const returnTo = useRef<Element | null>(null)
  const giveBack = () => {
    const back = returnTo.current
    if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true })
  }
  useEffect(() => {
    returnTo.current = document.activeElement
    field.current?.focus({ preventScroll: true })
  }, [field])
  // Another place chosen under an open field (Shift-click, a wider part) brings the words back to focus.
  // biome-ignore lint/correctness/useExhaustiveDependencies: the place is what moves the focus
  useEffect(() => {
    if (mark.path) field.current?.focus({ preventScroll: true })
  }, [mark.path, mark.others?.length])
  // Closed from elsewhere (Escape in the page, the last place removed): focus still goes back, never
  // to the page's body.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only the unmount gives the focus back
  useEffect(
    () => () => {
      const active = document.activeElement
      if (active && active !== document.body && active.isConnected) return
      giveBack()
    },
    [],
  )
  return giveBack
}
