import { useEffect, useState } from "react"
import { gentleNow } from "../motion.ts"
import type { TourEnd } from "./Tour.tsx"

/** How long the words take to fade out before the page changes, and the whole tour before it ends (ms). */
const MOTION = { full: { leave: 140, out: 200 }, gentle: { leave: 100, out: 160 } }
export const tourDurations = () => (gentleNow() ? MOTION.gentle : MOTION.full)

/** How long a part may take to open, and how long a part that was there may be away (ms). */
export const TOUR_WAIT = { open: 8000, back: 1500 }

/** The stop's part did not open, or was closed: the card goes on without a ring instead of waiting. */
export function useTourLost(at: number, pending: boolean, gone: boolean): boolean {
  const [lost, setLost] = useState<number | null>(null)
  const missing = pending || gone
  useEffect(() => {
    if (!missing) {
      setLost(null)
      return
    }
    const timer = window.setTimeout(() => setLost(at), pending ? TOUR_WAIT.open : TOUR_WAIT.back)
    return () => window.clearTimeout(timer)
  }, [at, missing, pending])
  return missing && lost === at
}

const EDITABLE_TARGET =
  "input, textarea, select, [contenteditable]:not([contenteditable=false]), [role=textbox], .xterm, [data-testid=agent-window]"

export function useTourReachable(tour: HTMLDivElement | null) {
  useEffect(() => {
    if (tour === null) return
    const reach = () => {
      if (tour.getAttribute("aria-hidden") !== null) tour.removeAttribute("aria-hidden")
      if (tour.hasAttribute("inert")) tour.removeAttribute("inert")
    }
    reach()
    const watch = new MutationObserver(reach)
    watch.observe(tour, { attributes: true, attributeFilter: ["aria-hidden", "inert"] })
    return () => watch.disconnect()
  }, [tour])
}

export function useTourAcknowledgePaint(args: {
  tipNode: HTMLDivElement | null
  placed: boolean
  pending: boolean
  onShown?: () => void
}) {
  const { tipNode, placed, pending, onShown } = args
  useEffect(() => {
    if (!tipNode || !placed || pending || !onShown) return
    const acknowledgePaint = () => {
      const body = tipNode.querySelector<HTMLElement>(".q-tour-body")
      if (body && getComputedStyle(body).opacity === "1" && body.getBoundingClientRect().height > 0)
        onShown()
    }
    acknowledgePaint()
    tipNode.addEventListener("animationend", acknowledgePaint)
    tipNode.addEventListener("transitionend", acknowledgePaint)
    return () => {
      tipNode.removeEventListener("animationend", acknowledgePaint)
      tipNode.removeEventListener("transitionend", acknowledgePaint)
    }
  }, [tipNode, placed, pending, onShown])
}

type TourKeys = {
  onPause: () => void
  onForward: () => void
  onBack: () => void
  /** The stop has just settled: a dialog it opened may hold the focus until Next takes it back. */
  settling: () => boolean
}

function dispatchTourKey(event: KeyboardEvent, handlers: TourKeys): void {
  const target = event.target instanceof Element ? event.target : null
  const dialog = target?.closest('[data-slot="dialog-content"]:not([data-testid="new-task"])')
  const stolen = Boolean(dialog) && handlers.settling()
  if (dialog && !stolen) return
  if (event.key === "Escape") {
    event.preventDefault()
    event.stopPropagation()
    handlers.onPause()
    return
  }
  if (!stolen && target?.closest(EDITABLE_TARGET)) return
  if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return
  event.preventDefault()
  event.stopPropagation()
  if (event.key === "ArrowRight") handlers.onForward()
  else handlers.onBack()
}

export function useTourKeyboard(args: TourKeys) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => dispatchTourKey(event, args)
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  })
}

export function scheduleTourTransition(args: {
  to: number
  current: number
  total: number
  phase: "rest" | "leave" | "out"
  pending: boolean
  timer: React.RefObject<number>
  setPhase: (phase: "rest" | "leave" | "out") => void
  restore: () => void
  onEnd: (end: TourEnd) => void
  onMove: (to: number) => void
}): void {
  const { to, current, total, phase, pending, timer, setPhase, restore, onEnd, onMove } = args
  if (phase !== "rest" || pending || to === current || to < 0) return
  const { leave, out } = tourDurations()
  window.clearTimeout(timer.current)
  if (to >= total) {
    setPhase("out")
    timer.current = window.setTimeout(() => {
      restore()
      onEnd({ how: "done", at: current })
    }, out)
    return
  }
  setPhase("leave")
  timer.current = window.setTimeout(() => {
    setPhase("rest")
    onMove(to)
  }, leave)
}

export function scheduleTourLeave(args: {
  how: "skip" | "pause"
  current: number
  phase: "rest" | "leave" | "out"
  timer: React.RefObject<number>
  setPhase: (phase: "rest" | "leave" | "out") => void
  restore: () => void
  onEnd: (end: TourEnd) => void
}): void {
  const { how, current, phase, timer, setPhase, restore, onEnd } = args
  if (phase === "out") return
  window.clearTimeout(timer.current)
  setPhase("out")
  timer.current = window.setTimeout(() => {
    restore()
    onEnd({ how, at: current })
  }, tourDurations().out)
}
