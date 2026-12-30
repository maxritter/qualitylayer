import { type RefObject, useCallback, useEffect, useRef } from "react"
import type { ArtifactScroll } from "./ArtifactPageFrame.tsx"

/** The zoom steps − and + move through. */
export const STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.25, 1.5, 2]

const SCROLL_KEYS = new Set([
  "PageDown",
  "PageUp",
  "ArrowDown",
  "ArrowUp",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
])

const HANDLED_KEYS = new Set(["f", "F", "Escape", "+", "=", "-", "0"])

const OPEN_OVERLAY_SELECTOR =
  '[role="dialog"][data-open], [role="menu"], [data-slot="select-positioner"][data-open]'

const typingIn = (el: Element | null): boolean =>
  el instanceof HTMLElement &&
  (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))

export function nextZoomStep(now: number, by: 1 | -1): number {
  const next =
    by > 0 ? STEPS.find((s) => s > now + 0.001) : [...STEPS].reverse().find((s) => s < now - 0.001)
  return next ?? now
}

function scrollUnitMultiplier(
  unit: ArtifactScroll["unit"],
  clientSize: number,
  scale: number,
): number {
  if (unit === 1) return 16
  if (unit === 2) return clientSize
  if (unit === 3) return scale
  return 1
}

function scrollCanvasForKey(el: HTMLElement, pressed: string) {
  if (pressed === "Home" || pressed === "End") {
    el.scrollTo?.({ top: pressed === "Home" ? 0 : el.scrollHeight - el.clientHeight })
    return
  }
  const verticalMap: Record<string, number> = {
    PageDown: el.clientHeight * 0.85,
    PageUp: -el.clientHeight * 0.85,
    ArrowDown: 40,
    ArrowUp: -40,
  }
  const horizontalMap: Record<string, number> = {
    ArrowRight: 40,
    ArrowLeft: -40,
  }
  el.scrollBy?.({
    top: verticalMap[pressed] ?? 0,
    left: horizontalMap[pressed] ?? 0,
  })
}

type KeyState = {
  commentKey: (key: string) => boolean
  fullScreen: boolean
  onFullScreen: (on: boolean) => void
  step: (by: 1 | -1) => void
  onResetZoom: () => void
  /** Escape first lets go of the places chosen on the page; true when there were some. */
  letGo: () => boolean
}

function dispatchArtifactKey(
  pressed: string,
  at: KeyState,
  el: HTMLElement | null,
  fragment: RefObject<{ x: number; y: number } | null>,
) {
  if (pressed === "j" || pressed === "k") return at.commentKey(pressed)
  if (el && SCROLL_KEYS.has(pressed)) {
    fragment.current = null
    scrollCanvasForKey(el, pressed)
    return
  }
  if (pressed === "Escape") {
    if (!at.letGo() && at.fullScreen) at.onFullScreen(false)
    return
  }
  if (pressed === "f" || pressed === "F") at.onFullScreen(!at.fullScreen)
  else if (pressed === "+" || pressed === "=") at.step(1)
  else if (pressed === "-") at.step(-1)
  else if (pressed === "0") {
    fragment.current = null
    at.onResetZoom()
  }
}

function shouldHandleKeyEvent(event: KeyboardEvent, canvas: HTMLElement | null): boolean {
  const modified = event.metaKey || event.ctrlKey || event.altKey
  if (modified || event.defaultPrevented || event.isComposing) return false
  if (typingIn(document.activeElement) || document.querySelector(OPEN_OVERLAY_SELECTOR))
    return false
  if (event.key === "j" || event.key === "k") return !event.shiftKey
  if (SCROLL_KEYS.has(event.key)) return Boolean(canvas?.contains(document.activeElement))
  return HANDLED_KEYS.has(event.key)
}

export function useArtifactPageKeys(
  args: KeyState & {
    canvas: RefObject<HTMLElement | null>
    fragment: RefObject<{ x: number; y: number } | null>
  },
) {
  const { canvas, fragment } = args
  const now = useRef<KeyState>(args)
  now.current = args

  const onKeyName = useCallback(
    (pressed: string) => dispatchArtifactKey(pressed, now.current, canvas.current, fragment),
    [canvas, fragment],
  )

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!shouldHandleKeyEvent(event, canvas.current)) return
      if (onKeyName(event.key) !== false) event.preventDefault()
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [canvas, onKeyName])

  return onKeyName
}

/** Scrolls the App's own box as the page in it was asked to. */
export function scrollAsAsked(
  box: Element | null | undefined,
  { x, y, unit }: ArtifactScroll,
  scale = 1,
): void {
  box?.scrollBy?.({
    left: x * scrollUnitMultiplier(unit, box.clientWidth, scale),
    top: y * scrollUnitMultiplier(unit, box.clientHeight, scale),
  })
}
