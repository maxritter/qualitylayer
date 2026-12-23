// Moving about on a drawn page: the App's own scroller goes to a place of the page, and the focus goes
// into its frame, on the heading or the part that was asked for.

import type { RefObject } from "react"
import type { ArtifactLayout } from "../../artifact/ArtifactPageFrame.tsx"
import { PAGE_BLEED } from "./page-look.ts"

type Box = HTMLElement | null

export const scrollerOf = (el: Box) => el?.closest<HTMLElement>("[data-scroll-root]") ?? null

/** How far the scroller's top is into the page. */
export function readAt(box: Box): { scroller: HTMLElement; y: number } | null {
  const scroller = scrollerOf(box)
  if (box === null || scroller === null) return null
  return { scroller, y: scroller.getBoundingClientRect().top - box.getBoundingClientRect().top }
}

export type PageJumps = {
  jump: (top: number) => void
  /** Scrolls to the page's own heading and gives it the focus; false when it is not there. */
  jumpHeading: (at: number) => boolean
  /** Goes to the part that names this file and gives it the focus. */
  showCode: (path: string) => void
}

export function pageJumps(
  box: RefObject<HTMLDivElement | null>,
  layout: ArtifactLayout | null,
  tell: (data: Record<string, unknown>) => void,
): PageJumps {
  const jump = (top: number) => {
    const at = readAt(box.current)
    at?.scroller.scrollBy({ top: top - PAGE_BLEED - at.y - 20, behavior: "smooth" })
  }
  const land = (top: number | undefined, on: Record<string, unknown>) => {
    const frame = box.current?.querySelector<HTMLElement>(".stop-frame:not([data-behind]) iframe")
    if (top === undefined || !frame) return false
    jump(top)
    frame.focus({ preventScroll: true })
    tell(on)
    return true
  }
  return {
    jump,
    jumpHeading: (at) => land(layout?.headings?.[at]?.top, { kind: "heading", at }),
    showCode: (path) => {
      const place = layout?.code?.find((each) => each.path === path)
      land(place?.top, { kind: "focus-code", path })
    },
  }
}
