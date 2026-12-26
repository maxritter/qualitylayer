// The keys of a row of tabs: ← and → go round it, Home and End go to its ends. Each tab takes them
// itself, as the one that holds the focus.

import type { KeyboardEvent } from "react"

const STEPS: Record<string, (at: number, count: number) => number> = {
  ArrowLeft: (at, count) => (at + count - 1) % count,
  ArrowRight: (at, count) => (at + 1) % count,
  Home: () => 0,
  End: (_, count) => count - 1,
}

/** The tab the key goes to in this tab's row, or none when the key is not one of theirs. */
export function tabForKey(
  event: KeyboardEvent<HTMLElement>,
  tabs = '[role="tab"]',
): HTMLElement | undefined {
  const step = Object.hasOwn(STEPS, event.key) ? STEPS[event.key] : undefined
  const row = event.currentTarget.closest('[role="tablist"]')
  if (!step || !row) return undefined
  const all = [...row.querySelectorAll<HTMLElement>(tabs)]
  const at = all.indexOf(event.currentTarget)
  if (at < 0) return undefined
  event.preventDefault()
  return all[step(at, all.length)]
}

/** The sidebar's tabs open as the keys reach them; one that is off is passed over. */
export function openTabForKey(event: KeyboardEvent<HTMLElement>): void {
  const next = tabForKey(event, '[role="tab"]:not(:disabled):not([aria-disabled="true"])')
  if (!next) return
  event.stopPropagation()
  next.click()
  next.focus()
}
