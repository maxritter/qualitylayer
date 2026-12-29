import { useSyncExternalStore } from "react"
import type { LibraryGroup, LibraryRow } from "./model.ts"

export const FAVORITES_PREF = "qualitylayer-artifact-favorites-v1"
const CHANGED = "qualitylayer:artifact-favorites"
const MAX_FAVORITES = 500

export const favoriteId = (project: string, name: string): string =>
  JSON.stringify(["lasting", project, name])
export const personalFavoriteKey = (project: string, file: string): string =>
  JSON.stringify(["personal", project, file])

export const rowFavoriteKey = (row: Exclude<LibraryRow, { kind: "broken" }>): string =>
  row.kind === "lasting"
    ? favoriteId(row.owner, row.artifact.name)
    : personalFavoriteKey(row.owner, row.artifact.file)

export function favoriteRows(
  ids: readonly string[],
  groups: LibraryGroup[],
): { row: LibraryRow; group: LibraryGroup }[] {
  const rows = new Map<string, { row: LibraryRow; group: LibraryGroup }>()
  for (const group of groups)
    for (const row of group.rows) {
      if (row.kind === "broken") continue
      const id = rowFavoriteKey(row)
      if (!rows.has(id) || (row.kind === "lasting" && row.own)) rows.set(id, { row, group })
    }
  return ids.flatMap((id) => {
    const found = rows.get(id)
    return found ? [found] : []
  })
}

type Failure = {
  id: string
  title: string
  selected: boolean
  message: string
  nextId?: string
  at?: number
}
type Snapshot = { ids: readonly string[]; error: Failure | null }
const EMPTY: Snapshot = { ids: [], error: null }
let failure: Failure | null = null
let cachedRaw: string | null = null
let cached: Snapshot = EMPTY

/** Where this browser kept the favorites before the rename; the first read takes them over. */
const STORED_FAVORITES_PREF = "qualitylayer-design-favorites-v1"

function read(): string {
  try {
    const own = localStorage.getItem(FAVORITES_PREF)
    if (own !== null) return own
    const stored = localStorage.getItem(STORED_FAVORITES_PREF)
    if (stored === null) return "[]"
    localStorage.setItem(FAVORITES_PREF, stored)
    localStorage.removeItem(STORED_FAVORITES_PREF)
    return stored
  } catch {
    return cachedRaw ?? "[]"
  }
}

function parse(raw: string): string[] {
  if (raw.length > 256_000) return []
  try {
    const value: unknown = JSON.parse(raw)
    if (!Array.isArray(value)) return []
    return [
      ...new Set(
        value.filter((id): id is string => {
          if (typeof id !== "string" || id.length > 1500) return false
          try {
            const key: unknown = JSON.parse(id)
            // An older version also starred teammates' artifacts (["shared", id]); those are dropped.
            return (
              Array.isArray(key) &&
              key.length === 3 &&
              ["lasting", "personal"].includes(key[0]) &&
              key
                .slice(1)
                .every(
                  (part) => typeof part === "string" && part.length > 0 && !part.includes("\0"),
                )
            )
          } catch {
            return false
          }
        }),
      ),
    ].slice(0, MAX_FAVORITES)
  } catch {
    return []
  }
}

function snapshot(): Snapshot {
  const raw = read()
  if (raw !== cachedRaw || cached.error !== failure) {
    cachedRaw = raw
    cached = { ids: parse(raw), error: failure }
  }
  return cached
}

function announce(): void {
  window.dispatchEvent(new Event(CHANGED))
}

function subscribe(listener: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key === null || event.key === FAVORITES_PREF) listener()
  }
  window.addEventListener(CHANGED, listener)
  window.addEventListener("storage", storage)
  return () => {
    window.removeEventListener(CHANGED, listener)
    window.removeEventListener("storage", storage)
  }
}

export function dismissFavoriteError(): void {
  failure = null
  announce()
}

/** Save before changing the visible state, so blocked storage never looks like a successful star. */
export function setFavorite(id: string, title: string, selected: boolean, at?: number): boolean {
  const current = snapshot().ids
  if (selected && !current.includes(id) && current.length >= MAX_FAVORITES) {
    failure = {
      id,
      title,
      selected,
      message: "You have 500 favorites. Remove one before adding another.",
    }
    announce()
    return false
  }
  const ids = selected ? [...current] : current.filter((key) => key !== id)
  if (selected && !ids.includes(id)) ids.splice(at ?? ids.length, 0, id)
  try {
    localStorage.setItem(FAVORITES_PREF, JSON.stringify(ids))
  } catch {
    failure = {
      id,
      title,
      selected,
      at,
      message: "Could not update favorites. Your favorites have not changed.",
    }
    announce()
    return false
  }
  failure = null
  announce()
  return true
}

/** An explicit filename rename keeps its shortcut in the same place. */
export function moveFavorite(id: string, nextId: string, title: string): boolean {
  const current = snapshot().ids
  if (!current.includes(id)) return true
  const ids = [...new Set(current.map((key) => (key === id ? nextId : key)))]
  try {
    localStorage.setItem(FAVORITES_PREF, JSON.stringify(ids))
  } catch {
    failure = {
      id,
      nextId,
      title,
      selected: true,
      message: "Could not update favorites. Your favorites have not changed.",
    }
    announce()
    return false
  }
  failure = null
  announce()
  return true
}

export async function deleteFavorite<T>(
  id: string,
  title: string,
  remove: () => Promise<T>,
): Promise<T> {
  const at = snapshot().ids.indexOf(id)
  if (at < 0) return remove()
  if (!setFavorite(id, title, false))
    throw new Error("The artifact was not deleted because its favorite could not be saved.")
  try {
    return await remove()
  } catch (cause) {
    if (at >= 0) setFavorite(id, title, true, at)
    throw cause
  }
}

export function retryFavorite(): void {
  if (failure === null) return
  if (failure.nextId !== undefined) moveFavorite(failure.id, failure.nextId, failure.title)
  else setFavorite(failure.id, failure.title, failure.selected, failure.at)
}

export function useArtifactFavorites(): Snapshot {
  return useSyncExternalStore(subscribe, snapshot, () => EMPTY)
}
