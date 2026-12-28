// The arrow keys, Home and End along the steps, and the open one kept in view when the row scrolls.

import type { KeyboardEvent } from "react"

const KEYS = new Set(["ArrowLeft", "ArrowRight", "Home", "End"])

function nextOf(key: string, at: number, count: number): number {
  if (key === "Home") return 0
  if (key === "End") return count - 1
  return (at + (key === "ArrowRight" ? 1 : -1) + count) % count
}

export function moveAlongSteps(event: KeyboardEvent<HTMLElement>): void {
  if (!KEYS.has(event.key)) return
  const steps = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("button.tb-step")]
  const at = steps.indexOf(document.activeElement as HTMLButtonElement)
  if (at < 0) return
  event.preventDefault()
  const next = steps[nextOf(event.key, at, steps.length)]
  next?.focus()
  next?.scrollIntoView?.({ block: "nearest", inline: "nearest" })
}

/** Brings the step in view into a row that is narrower than its steps. */
export function showCurrentStep(row: HTMLElement | null): void {
  const current = row?.querySelector<HTMLElement>("[aria-current]")
  if (!row || !current || row.scrollWidth <= row.clientWidth) return
  const [box, at] = [row.getBoundingClientRect(), current.getBoundingClientRect()]
  if (at.left >= box.left && at.right <= box.right) return
  row.scrollLeft += at.left - box.left - (box.width - at.width) / 2
}
