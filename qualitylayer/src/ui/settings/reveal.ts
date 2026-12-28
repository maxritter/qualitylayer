// A row found by the search is opened in two steps: the sidebar names the row and sends the page to
// its section; the page scrolls the row into view and marks it. The page hears the request as it is
// made (a row of the section already open), or takes it once the section it names has rendered. A
// request is used once, and one the person has moved past is dropped.

import { ROW_ALIASES } from "./sections.ts"

let asked: { tab: string; row: string } | null = null
const listeners = new Set<() => void>()

/** The sidebar: show this row (or group) once `tab` is on screen, now if it is. */
export function askReveal(tab: string, row: string): void {
  asked = { tab, row }
  for (const listener of listeners) listener()
}

/** The page: hear a request as it is made. Returns the cleanup. */
export function onReveal(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** The row asked for in `tab`, once; a request for another section stays for that section. */
export function takeReveal(tab: string): string | null {
  if (asked === null || asked.tab !== tab) return null
  const { row } = asked
  asked = null
  return row
}

/** A section has just rendered: its row if one was asked for, and any request for another is dropped. */
export function settleReveal(tab: string): string | null {
  const row = takeReveal(tab)
  asked = null
  return row
}

/** How long the row stays marked. */
const SHOWN_MS = 2400

/** The row or group whose name starts with `row`, or with what the page calls it elsewhere. */
function findNamed(root: ParentNode, row: string): Element | null {
  const names = [row, ...(ROW_ALIASES[row] ?? [])]
  const starts = (el: Element | null) =>
    names.some((name) => el?.textContent?.trim().startsWith(name) === true)
  const named = Array.from(root.querySelectorAll(".q-sr")).find((candidate) =>
    starts(candidate.querySelector(".q-sr-n")),
  )
  if (named !== undefined) return named
  return (
    Array.from(root.querySelectorAll(".q-sg")).find((group) =>
      starts(group.querySelector(".q-sg-h h2")),
    ) ?? null
  )
}

/**
 * Scroll the row whose name starts with `row` into view and mark it for a moment. One of a section
 * that is still loading is found when it renders; nothing is read, and the watching ends with the
 * mark. Returns the cleanup.
 */
export function showRow(root: ParentNode, row: string): () => void {
  let found: Element | null = null
  const observer = new MutationObserver(() => look())
  const look = () => {
    if (found !== null) return
    found = findNamed(root, row)
    if (found === null) return
    observer.disconnect()
    // A group can be taller than the window: it starts at its title, not in its middle.
    found.scrollIntoView?.({ block: found.matches(".q-sg") ? "start" : "center" })
    found.setAttribute("data-found", "")
  }
  const end = () => {
    observer.disconnect()
    found?.removeAttribute("data-found")
  }
  observer.observe(root as Node, { childList: true, subtree: true })
  look()
  const timer = setTimeout(end, SHOWN_MS)
  return () => {
    clearTimeout(timer)
    end()
  }
}
