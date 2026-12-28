// The versions of a stop's page a window holds: the one on the screen, the one laid out behind it, and
// the one that waits. What stands on the screen is always the version it is said to be, or `mixed`.

import { shownVersion } from "../../../core/stop/page-stamp.ts"
import type { PageMade } from "../../artifact/edit/page-edit-queue.ts"

/**
 * `drawn`: what the frame was loaded with, when the person changed the page in it since. `mixed`: the
 * frame holds words of theirs that this version does not, so what is on the screen is no version at all.
 */
export type DrawnVersion = {
  n: number
  file: string
  html: string
  drawn?: string
  mixed?: true
}

export type Held = {
  owner: string
  shown: DrawnVersion | null
  /** Laid out behind the shown one, about to take its place. */
  next: DrawnVersion | null
  /** The person asked for `next`: it takes its place whatever they do. */
  asked: boolean
  /** Waits until the person asks for it. */
  newer: DrawnVersion | null
}

export const NONE = { shown: null, next: null, asked: false, newer: null }

/** What the arrival of `html` changes: nothing, a quiet swap, or a version that waits. */
export function arrive(held: Held, version: DrawnVersion, reading: boolean): Held {
  if (held.shown === null || held.shown.file !== version.file)
    return { ...held, shown: version, next: null, newer: null }
  if (held.next?.html === version.html) return held
  // The page may hold more than their change: then the frame still has to be drawn anew.
  if (held.shown.html === version.html && !held.shown.mixed)
    return { ...held, next: null, newer: held.newer?.html === version.html ? held.newer : null }
  return reading
    ? { ...held, next: null, newer: version }
    : { ...held, next: version, asked: false, newer: null }
}

/** Their own words, saved after they left and came back: they stand there without being asked for. */
export function returned(held: Held, version: DrawnVersion): Held {
  const now = arrive(held, version, false)
  return now.next === null ? now : { ...now, asked: true }
}

/**
 * The version behind is laid out: it takes the place of the one shown, or waits when the person began
 * to read or write meanwhile.
 */
export function promoted(was: Held, n: number, reading: boolean): Held {
  if (was.next?.n !== n) return was
  return reading && !was.asked
    ? { ...was, next: null, newer: was.next }
    : { ...was, shown: was.next, next: null }
}

/** The person asked for the version that waited. */
export const asked = (was: Held): Held =>
  was.newer === null ? was : { ...was, next: was.newer, asked: true, newer: null }

/** Words of theirs that were not saved stand in the frame: it is no version until it is drawn anew. */
export const spoiled = (was: Held, frame: number | undefined): Held =>
  was.shown === null || (frame !== undefined && was.shown.n !== frame)
    ? was
    : { ...was, shown: { ...was.shown, mixed: true } }

/**
 * Whether the page after a change holds more than the frame shows. It was made on a version that never
 * stood here, or in a frame that held other words already: that one stays what it was until it is drawn anew.
 */
function holdsNews(shown: DrawnVersion, from: PageMade["from"]): boolean {
  const known = shownVersion(shown.html)
  return shown.mixed === true || (from !== undefined && known !== undefined && from !== known)
}

/**
 * The person's own change of the page: it is the version on the screen at once. The frame shows it
 * already, unless it has to be drawn again (`redraw`: Undo, a restored version).
 */
export function adopted(
  was: Held,
  version: DrawnVersion,
  made: PageMade & { reading: boolean },
): Held {
  const { shown } = was
  const { redraw, from, frame } = made
  if (shown === null) return was
  if (redraw) return { ...was, next: version, asked: true, newer: null }
  // It was typed in a frame that is gone: this one does not show it yet.
  if (frame !== undefined && frame !== shown.n) return arrive(was, version, made.reading)
  // A version they asked for is still laid out: this one holds it and their change.
  const wanted = was.next !== null && was.asked
  if (wanted || holdsNews(shown, from)) {
    const places = wanted ? { next: version, newer: null } : { next: null, newer: version }
    return { ...was, ...places, shown: { ...shown, mixed: true } }
  }
  // One that waited is in this version too: what waits is never older than what they wrote.
  const newer = was.newer === null && was.next === null ? null : version
  const mine = { ...shown, html: version.html, drawn: shown.drawn ?? shown.html }
  return { ...was, shown: mine, next: null, newer }
}

export const heldBy = (was: Held, owner: string): Held =>
  was.owner === owner ? was : { owner, ...NONE }
