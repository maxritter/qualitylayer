import { type RefObject, useLayoutEffect, useState } from "react"
import { bringIntoView, ringOf } from "./geometry.ts"
import { type Box, placeCard, type TourStop } from "./stops.ts"

export const CARD = { w: 328, h: 210 }

export type PositionedStop = {
  index: number
  stop: TourStop
  ring: Box
  dialog: string
  place: { left: number; top: number } | null
}

/** The workflow step each place sits on; the page is not ready while another step is current. */
const STEP_OF: Partial<Record<TourStop["place"], string>> = {
  questions: "Plan",
  plan: "Plan",
  build: "Plan",
  conversation: "Implement",
  terminal: "Implement",
  files: "Implement",
  report: "Implement",
  verify: "Verify",
  review: "Verify",
}

const MUTATION_ATTRS = [
  "class",
  "style",
  "hidden",
  "aria-current",
  "aria-selected",
  "aria-checked",
  "data-state",
  "data-open",
  "data-popup-open",
]

function hasFiniteRunningAnimation(node: Element): boolean {
  return (
    node
      .getAnimations?.()
      .some(
        (animation) =>
          animation.playState === "running" &&
          animation.effect?.getComputedTiming().iterations !== Infinity,
      ) ?? false
  )
}

export function readyFor(stop: TourStop): boolean {
  // A task that is still opening draws the loaded header, step row included, round an outline of the page:
  // the step is current there, but what the stop points at has not arrived.
  if (document.querySelector('[data-testid="task-loading"][aria-busy="true"]') !== null)
    return false
  const step = STEP_OF[stop.place]
  if (
    step &&
    !document
      .querySelector("[data-testid=task-steps] nav [aria-current=step]")
      ?.textContent?.startsWith(step)
  )
    return false
  for (let node = document.querySelector(stop.sel); node; node = node.parentElement) {
    if (hasFiniteRunningAnimation(node)) return false
  }
  return true
}

function sameBox(a: Box, b: Box): boolean {
  return a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h
}

function samePositioned(
  old: PositionedStop,
  next: { dialog: string; place: { left: number; top: number }; ring: Box },
): boolean {
  if (old.dialog !== next.dialog || !sameBox(old.ring, next.ring)) return false
  return old.place?.left === next.place.left && old.place?.top === next.place.top
}

function computePlace(ring: Box, tip: HTMLDivElement | null, cardSide: TourStop["card"]) {
  return placeCard(
    ring,
    window.innerWidth,
    window.innerHeight - 52,
    {
      w: Math.min(CARD.w, window.innerWidth - 24),
      h: Math.min(window.innerHeight - 84, tip?.getBoundingClientRect().height || CARD.h),
    },
    cardSide,
  )
}

function nextPositioned(
  old: PositionedStop | null,
  i: number,
  stop: TourStop,
  ring: Box,
  tip: HTMLDivElement | null,
): PositionedStop {
  const dialog = document.querySelector("[role=dialog]:not(.q-tour-tip)")
  const key = dialog?.id || (dialog ? "modal" : "page")
  if (old?.index !== i) return { index: i, stop, ring, dialog: key, place: null }
  const place = computePlace(ring, tip, stop.card)
  if (samePositioned(old, { dialog: key, place, ring })) return old
  return { index: i, stop, ring, dialog: key, place }
}

function observeStopTargets(resize: ResizeObserver, stop: TourStop): void {
  for (const selector of [stop.sel, stop.also]) {
    const target = selector ? document.querySelector(selector) : null
    if (target) resize.observe(target)
  }
}

function subscribeLayoutEvents(schedule: () => void): () => void {
  const mutations = new MutationObserver((records) => {
    const external = records.some(
      (record) => !(record.target instanceof Element && record.target.closest(".q-tour")),
    )
    if (external) schedule()
  })
  mutations.observe(document.body, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: MUTATION_ATTRS,
  })
  window.addEventListener("resize", schedule)
  window.addEventListener("scroll", schedule, true)
  document.addEventListener("animationend", schedule, true)
  document.addEventListener("transitionend", schedule, true)
  return () => {
    mutations.disconnect()
    window.removeEventListener("resize", schedule)
    window.removeEventListener("scroll", schedule, true)
    document.removeEventListener("animationend", schedule, true)
    document.removeEventListener("transitionend", schedule, true)
  }
}

function measureStop(args: {
  i: number
  stop: TourStop
  opened: number
  tip: HTMLDivElement | null
  resize: ResizeObserver
  schedule: () => void
  setPositioned: React.Dispatch<React.SetStateAction<PositionedStop | null>>
}): void {
  const { i, stop, opened, tip, resize, schedule, setPositioned } = args
  if (!readyFor(stop)) return
  if (performance.now() - opened < 1500 && bringIntoView(stop)) {
    schedule()
    return
  }
  const ring = ringOf(stop)
  if (!ring) return
  observeStopTargets(resize, stop)
  setPositioned((old) => nextPositioned(old, i, stop, ring, tip))
}

export function useTourPosition(
  i: number,
  stop: TourStop | undefined,
  tip: RefObject<HTMLDivElement | null>,
): { positioned: PositionedStop | null; gone: boolean } {
  const [positioned, setPositioned] = useState<PositionedStop | null>(null)
  // The part is not on the page: it never opened, or the person closed it.
  const [gone, setGone] = useState(false)

  useLayoutEffect(() => {
    if (!stop) return
    let frame = 0
    let over = false
    const opened = performance.now()
    const resize = new ResizeObserver(() => schedule())
    const run = () => {
      if (!over) {
        setGone(ringOf(stop) === null)
        measureStop({ i, stop, opened, tip: tip.current, resize, schedule, setPositioned })
      }
    }
    const schedule = () => {
      if (frame || over) return
      frame = requestAnimationFrame(() => {
        frame = 0
        run()
      })
    }
    const unlisten = subscribeLayoutEvents(schedule)
    run()
    return () => {
      over = true
      cancelAnimationFrame(frame)
      resize.disconnect()
      unlisten()
    }
  }, [i, stop, tip])

  // The new copy is measured while hidden, then its ring, position and controls paint together.
  useLayoutEffect(() => {
    if (!positioned || positioned.index !== i || positioned.place) return
    const ring = ringOf(positioned.stop) ?? positioned.ring
    const place = computePlace(ring, tip.current, positioned.stop.card)
    setPositioned({ ...positioned, ring, place })
  }, [i, positioned, tip])

  return { positioned, gone }
}
