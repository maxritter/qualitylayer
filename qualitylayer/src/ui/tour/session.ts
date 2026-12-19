import { type TourLength, tourStops } from "./stops.ts"

// What the first-run page and the tour hand to each other across the page load that ends the tour:
// the stop an Escape paused at (Home then offers Continue the tour), that the ending should play
// once on Home, and that the entrance has already played. Tab storage, so a new window starts afresh;
// every read falls back and every write is dropped when storage is missing or blocked. The tour's own
// preference snapshot only touches localStorage keys of the App, so none of these is cleared by it.

const PAUSED = "ql-tour-paused-v1"
const ENDING = "ql-tour-ending-v1"
const ENTERED = "ql-first-run-entered-v1"
const REVISION_SEEN = "ql-tour-content-revision-v1"
export const TOUR_CONTENT_REVISION = "12.2-workflow-chat-artifacts-team-settings-1"

/**
 * Browser-local note that this tour content was seen (shown, finished or skipped); outside the
 * preferences the example temporarily clears. The tour never starts by itself: Show me around starts it.
 */
export function acknowledgeTourRevision(): void {
  try {
    if (localStorage.getItem(REVISION_SEEN) !== TOUR_CONTENT_REVISION)
      localStorage.setItem(REVISION_SEEN, TOUR_CONTENT_REVISION)
  } catch {
    // The example stays usable when this browser cannot retain an acknowledgement.
  }
}

let enteredHere = false

function read(key: string): string | null {
  try {
    return sessionStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) sessionStorage.removeItem(key)
    else sessionStorage.setItem(key, value)
  } catch {
    // a per-tab convenience only
  }
}

export type PausedTour = { at: number; total: number }

/** The stop the person paused the tour at, with the tour's length then; null when none is kept. */
export function pausedTour(): PausedTour | null {
  const held = read(PAUSED)
  if (held === null) return null
  try {
    const value: unknown = JSON.parse(held)
    if (typeof value !== "object" || value === null) return null
    const { at, total, id } = value as Record<string, unknown>
    if (
      !Number.isInteger(at) ||
      !Number.isInteger(total) ||
      (at as number) <= 0 ||
      (at as number) >= (total as number)
    )
      return null
    const legacy = [
      "new",
      "questions",
      "plan",
      "build",
      "session",
      "session",
      "files",
      "report",
      "verify",
      "review",
      ...(total === 13 ? ["share"] : []),
      "status",
    ]
    const stops = pausedShort(total as number) ? tourStops("short") : tourStops()
    const stopId =
      typeof id === "string"
        ? id
        : total === 12 || total === 13
          ? legacy[at as number]
          : stops[at as number]?.id
    const mapped = stops.findIndex((stop) => stop.id === stopId)
    return mapped > 0 ? { at: mapped, total: stops.length } : null
  } catch {
    return null
  }
}

/** A paused tour of the Short tour's length was the Short tour. */
const pausedShort = (total: number): boolean => total === tourStops("short").length

/** The length the paused tour had, so Continue plays the same tour; Short when none is kept. */
export function pausedTourLength(): TourLength {
  try {
    const value: unknown = JSON.parse(read(PAUSED) ?? "null")
    const total = (value as { total?: unknown } | null)?.total
    return typeof total === "number" && !pausedShort(total) ? "full" : "short"
  } catch {
    return "short"
  }
}

export const pauseTour = (at: number, total: number, id?: string): void =>
  write(PAUSED, JSON.stringify({ at, total, id }))
export const clearPausedTour = (): void => write(PAUSED, null)

/** Done: the next Home plays the ending once. */
export const markTourEnding = (): void => write(ENDING, "1")

/** Whether the ending is waiting to play; asking takes it, so it plays once. */
export function takeTourEnding(): boolean {
  const held = read(ENDING) !== null
  if (held) write(ENDING, null)
  return held
}

/** Whether the first-run entrance has played in this tab; asking marks it as played. */
export function enteredBefore(): boolean {
  if (enteredHere || read(ENTERED) !== null) return true
  enteredHere = true
  write(ENTERED, "1")
  return false
}

/** For tests: forget that the entrance played. */
export function forgetEntered(): void {
  enteredHere = false
  write(ENTERED, null)
}
