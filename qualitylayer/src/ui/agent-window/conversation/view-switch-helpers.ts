import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import type { AgentView } from "../../../core/config-values.ts"

/** The free space the tab list keeps beyond its tabs' own width. */
const GAP = 12

/** The Chat header's width below which the switch shows its icons alone. */
const NARROW_BAR = 900

/** What a tab needs to show its name and count uncut, however wide the row stretches it. */
function tabNeed(tab: HTMLElement) {
  const range = document.createRange()
  range.selectNodeContents(tab)
  const style = getComputedStyle(tab)
  return (
    range.getBoundingClientRect().width +
    Number.parseFloat(style.paddingLeft) +
    Number.parseFloat(style.paddingRight)
  )
}

function observeResize(target: HTMLElement, onResize: () => void): (() => void) | undefined {
  onResize()
  if (typeof ResizeObserver === "undefined") return undefined
  const observer = new ResizeObserver(onResize)
  observer.observe(target)
  return () => observer.disconnect()
}

function findTabListRow(host: HTMLElement | null): { row: HTMLElement; list: HTMLElement } | null {
  let row = host?.parentElement ?? null
  while (row && !row.querySelector('[role="tablist"]')) row = row.parentElement
  const list = row?.querySelector<HTMLElement>('[role="tablist"]')
  return row && list ? { row, list } : null
}

function measureTabSpare(list: HTMLElement): number | undefined {
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')]
  if (tabs.length === 0) return undefined
  const gaps = (Number.parseFloat(getComputedStyle(list).columnGap) || 0) * (tabs.length - 1)
  return list.clientWidth - gaps - tabs.reduce((sum, tab) => sum + tabNeed(tab), 0)
}

function updateCompactFromSpare(
  before: boolean,
  spare: number,
  width: number,
  full: { current: number },
): boolean {
  if (!before) {
    full.current = width
    return spare < GAP
  }
  return spare - (full.current - width) >= GAP ? false : before
}

function watchTabCompact(
  host: RefObject<HTMLElement | null>,
  full: { current: number },
  setCompact: Dispatch<SetStateAction<boolean>>,
): (() => void) | undefined {
  const bar = host.current?.closest<HTMLElement>('[data-testid="chat-header"]')
  if (bar) {
    return observeResize(bar, () => setCompact(bar.clientWidth > 0 && bar.clientWidth < NARROW_BAR))
  }
  const found = findTabListRow(host.current)
  if (!found) return undefined
  return observeResize(found.row, () => {
    const node = host.current
    const spare = measureTabSpare(found.list)
    if (!node || spare === undefined) return
    const width = node.offsetWidth
    setCompact((before) => updateCompactFromSpare(before, spare, width, full))
  })
}

/**
 * Whether the switch shows its icons alone. The names show while the tab list has room beyond what its
 * tabs need; less than {@link GAP} to spare folds the switch, and it unfolds once the spare room fits the
 * width the names needed. The names stay as accessible names either way.
 */
export function useCompactSwitch(host: RefObject<HTMLElement | null>, tabs: boolean) {
  const [compact, setCompact] = useState(false)
  const full = useRef(0)
  // biome-ignore lint/correctness/useExhaustiveDependencies: compact changes the switch's width, which the next check reads
  useLayoutEffect(() => {
    if (tabs) return
    return watchTabCompact(host, full, setCompact)
  }, [compact, host, tabs])
  return compact
}

export function optionTabId(tabs: boolean, id: AgentView, tabId: string): string | undefined {
  if (!tabs) return undefined
  return id === "conversation" ? tabId.replace(/(?:terminal|agent)$/, "conversation") : tabId
}

export function optionTitle(options: {
  id: AgentView
  label: string
  off: boolean
  shellOff: boolean
  tabs: boolean
  compact: boolean
}): string | undefined {
  if (options.off) {
    if (options.shellOff) return "A plain terminal has no Conversation or Terminal view"
    return options.id === "conversation"
      ? "Not shown for another agent"
      : "The terminal is available only in the owner's local session"
  }
  return options.tabs || options.compact ? options.label : undefined
}
