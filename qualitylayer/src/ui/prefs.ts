// How the viewer left the Cockpit, kept in this browser: the project and agent
// filters, the grouping, the search, which panels were opened or closed by
// hand, the archive fold and the last page. Per-viewer conveniences only: task
// state lives behind the API, and the theme in the config. Storage can be
// missing or blocked; every read then falls back and every write is dropped.

import { useCallback, useMemo, useState } from "react"

export const PREF = {
  project: "qualitylayer-project",
  agent: "qualitylayer-agent",
  grouping: "qualitylayer-grouping",
  search: "qualitylayer-search",
  nav: "qualitylayer-nav",
  rail: "qualitylayer-rail",
  archived: "qualitylayer-archived-open",
  shipped: "qualitylayer-shipped-open",
  /** Home's Recently finished: `open` (the default) or `folded`. */
  homeShipped: "qualitylayer-home-shipped",
  /** How far back the Board's Shipped lane goes: `7` days (the default), `30` or `all`. */
  boardShipped: "qualitylayer-board-shipped",
  /** How the sidebar's list is grouped: by `project` (the default) or by `status`. */
  groupBy: "qualitylayer-group-by",
  /** The ids of the projects the viewer folded, as a JSON array. */
  folded: "qualitylayer-folded",
  /** The ids of the projects whose Shipped and archived fold the viewer opened, as a JSON array. */
  doneOpen: "qualitylayer-done-open",
  /** How tall the sidebar's task rows are: `detailed` (the default), `two` lines or `one`. Settings › Appearance and the View menu share it. */
  rows: "qualitylayer-rows",
  activity: "qualitylayer-sidebar-activity",
  need: "qualitylayer-need",
  scroll: "qualitylayer-scroll",
  route: "qualitylayer-route",
  workspace: "qualitylayer-workspace",
  theme: "qualitylayer-theme",
  /** Settings › Appearance › Animations (`system`, `full` or `reduced`), kept for the first paint. */
  animations: "qualitylayer-animations",
  /** Settings › Appearance › Font (`geist`, `system` or `atkinson`), kept for the first paint. */
  font: "qualitylayer-font",
  /** When the viewer last looked at each task, as a JSON object of task id to time: the unread dot of a detailed row. */
  seen: "qualitylayer-tasks-seen",
  /** The notes about files that came with a shared page the viewer closed, as a JSON array. */
  fileNotesRead: "qualitylayer-file-notes-read",
  /** A closed row of Implement or Verify the viewer opened: `qualitylayer-row-<row>`. */
  row: "qualitylayer-row",
} as const

export function stored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback
  } catch {
    return fallback
  }
}

export function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // per-viewer convenience only
  }
}

/**
 * A string preference: the stored value when it is one of `allowed` (any value
 * when `allowed` is omitted), else the fallback. Setting it stores it.
 */
export function usePref<T extends string>(
  key: string,
  fallback: T,
  allowed?: readonly T[],
): [T, (value: T) => void] {
  const [value, setValue] = useState<T>(() => {
    const kept = stored(key, fallback) as T
    return allowed === undefined || allowed.includes(kept) ? kept : fallback
  })
  const set = useCallback(
    (next: T) => {
      setValue(next)
      store(key, next)
    },
    [key],
  )
  return [value, set]
}

/**
 * A set of ids kept as a JSON array (the folded projects): the set, a way to flip one id, and a way
 * to replace the whole set (Fold all, Unfold all).
 */
export function useIdSet(
  key: string,
): [ReadonlySet<string>, (id: string) => void, (ids: readonly string[]) => void] {
  const [ids, setIds] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(stored(key, "[]")) as unknown
      return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : []
    } catch {
      return []
    }
  })
  const toggle = useCallback(
    (id: string) => {
      setIds((was) => {
        const next = was.includes(id) ? was.filter((x) => x !== id) : [...was, id]
        store(key, JSON.stringify(next))
        return next
      })
    },
    [key],
  )
  const assign = useCallback(
    (next: readonly string[]) => {
      const kept = [...new Set(next)]
      setIds(kept)
      store(key, JSON.stringify(kept))
    },
    [key],
  )
  return [useMemo(() => new Set(ids), [ids]), toggle, assign]
}

/** How far each page was scrolled, by its route, so reopening lands where the viewer left off. */
const SCROLL_KEPT = 40

function scrollMap(): Record<string, number> {
  try {
    const parsed = JSON.parse(stored(PREF.scroll, "{}")) as unknown
    return parsed !== null && typeof parsed === "object" ? (parsed as Record<string, number>) : {}
  } catch {
    return {}
  }
}

export function storedScroll(route: string): number {
  const top = scrollMap()[route]
  return typeof top === "number" && Number.isFinite(top) && top > 0 ? top : 0
}

export function storeScroll(route: string, top: number): void {
  const all = scrollMap()
  // Re-inserting moves the route to the end, so the oldest ones are the ones that fall off.
  delete all[route]
  if (top > 0) all[route] = Math.round(top)
  const keys = Object.keys(all)
  for (const old of keys.slice(0, Math.max(0, keys.length - SCROLL_KEPT))) delete all[old]
  store(PREF.scroll, JSON.stringify(all))
}
