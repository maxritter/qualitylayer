// Reads a stop's page and holds what the person looks at. A new version takes its place by itself while
// they are at the top; once they scrolled or are writing a comment it waits until they ask for it, so
// nothing moves under their eyes. The new version is laid out unseen first: the page never blinks.

import { useCallback, useEffect, useRef, useState } from "react"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"

/** `drawn`: what the frame was loaded with, when the person changed the page in it since. */
export type DrawnVersion = { n: number; file: string; html: string; drawn?: string }

type Held = {
  owner: string
  shown: DrawnVersion | null
  /** Laid out behind the shown one, about to take its place. */
  next: DrawnVersion | null
  /** Waits until the person asks for it. */
  newer: DrawnVersion | null
}

type Host = Pick<ArtifactHostValue, "load" | "identity" | "cache">

const NONE = { shown: null, next: null, newer: null }

/** Enough of the person's own versions for a read that was on its way while they went on typing. */
const OWN_KEPT = 20

/** What the arrival of `html` changes: nothing, a quiet swap, or a version that waits. */
export function arrive(held: Held, version: DrawnVersion, reading: boolean): Held {
  if (held.shown === null || held.shown.file !== version.file)
    return { ...held, shown: version, next: null, newer: null }
  if (held.shown.html === version.html) return { ...held, next: null, newer: null }
  if (held.next?.html === version.html) return held
  return reading ? { ...held, next: null, newer: version } : { ...held, next: version, newer: null }
}

/** The version behind is laid out: it takes the place of the one shown. */
const promoted = (was: Held, n: number): Held =>
  was.next?.n === n ? { ...was, shown: was.next, next: null } : was

/** The person asked for the version that waited. */
const asked = (was: Held): Held =>
  was.newer === null ? was : { ...was, next: was.newer, newer: null }

/**
 * The person's own change of the page: it is the version on the screen at once. The frame shows it
 * already, unless it has to be drawn again (`redraw`: Undo, a restored version).
 */
function adopted(was: Held, version: DrawnVersion, redraw: boolean): Held {
  const { shown } = was
  if (shown === null) return was
  if (redraw) return { ...was, next: version, newer: null }
  return { ...was, shown: { ...shown, html: version.html, drawn: shown.drawn ?? shown.html } }
}

const heldBy = (was: Held, owner: string): Held => (was.owner === owner ? was : { owner, ...NONE })

const wordsOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

export function useDrawnPage({
  host,
  file,
  signal,
  isReading,
}: {
  host: Host
  file: string
  /** Changes with the page's revision and with the results QualityLayer fills in. */
  signal: string
  /** Whether the person is past the top of the page or writing on it, asked when a version lands. */
  isReading: () => boolean
}) {
  const owner = `${host.identity ?? ""}:${file}`
  const count = useRef(0)
  const [held, setHeld] = useState<Held>(() => {
    const warm = host.cache?.read(file)?.text
    return { owner, ...NONE, shown: warm === undefined ? null : { n: 0, file, html: warm } }
  })
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The versions the person made here; another list with each one they add. */
  const own = useRef<string[]>([])
  /** Whose page was read since it was opened: until then what shows is only what was remembered. */
  const read = useRef<string | null>(null)
  const latest = useRef({ host, isReading })
  latest.current = { host, isReading }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signal and a retry are what read again
  useEffect(() => {
    let live = true
    setError(null)
    const before = own.current
    latest.current.host.load(file).then(
      (html) => {
        // The person typed on while this was read: their earlier version is late. Otherwise it is the page.
        const typedOn = own.current !== before
        if (!live || (typedOn && own.current.includes(html))) return
        count.current += 1
        const version = { n: count.current, file, html }
        const reading = read.current === owner && latest.current.isReading()
        read.current = owner
        setHeld((was) => arrive(heldBy(was, owner), version, reading))
      },
      (cause: unknown) => {
        if (live) setError(wordsOf(cause))
      },
    )
    return () => {
      live = false
    }
  }, [owner, file, signal, attempt])

  const promote = useCallback((n: number) => setHeld((was) => promoted(was, n)), [])
  const showNewer = useCallback(() => setHeld(asked), [])
  const adopt = useCallback(
    (html: string, redraw: boolean) => {
      own.current = [...own.current, html].slice(-OWN_KEPT)
      count.current += 1
      const version = { n: count.current, file, html }
      // Opened again, the page starts from what is remembered: the person's words, not those before.
      latest.current.host.cache?.write(file, html)
      setHeld((was) => (was.owner === owner ? adopted(was, version, redraw) : was))
    },
    [owner, file],
  )
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  return { ...heldBy(held, owner), error, retry, promote, showNewer, adopt }
}
