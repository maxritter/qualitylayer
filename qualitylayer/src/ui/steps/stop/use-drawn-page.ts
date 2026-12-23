// Reads a stop's page and holds what the person looks at. A new version takes its place by itself while
// they are at the top; once they scrolled or are writing a comment it waits until they ask for it, so
// nothing moves under their eyes. The new version is laid out unseen first: the page never blinks.

import { useCallback, useEffect, useRef, useState } from "react"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"

export type DrawnVersion = { n: number; file: string; html: string }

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

/** What the arrival of `html` changes: nothing, a quiet swap, or a version that waits. */
export function arrive(held: Held, version: DrawnVersion, reading: boolean): Held {
  if (held.shown === null || held.shown.file !== version.file)
    return { ...held, shown: version, next: null, newer: null }
  if (held.shown.html === version.html) return { ...held, next: null, newer: null }
  return reading ? { ...held, next: null, newer: version } : { ...held, next: version, newer: null }
}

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
  const latest = useRef({ host, isReading })
  latest.current = { host, isReading }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signal and a retry are what read again
  useEffect(() => {
    let live = true
    setError(null)
    latest.current.host.load(file).then(
      (html) => {
        if (!live) return
        count.current += 1
        const version = { n: count.current, file, html }
        setHeld((was) =>
          arrive(
            was.owner === owner ? was : { owner, ...NONE },
            version,
            latest.current.isReading(),
          ),
        )
      },
      (cause: unknown) => {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      },
    )
    return () => {
      live = false
    }
  }, [owner, file, signal, attempt])

  /** The version behind is laid out: it takes the place of the one shown. */
  const promote = useCallback((n: number) => {
    setHeld((was) => (was.next?.n === n ? { ...was, shown: was.next, next: null } : was))
  }, [])
  const showNewer = useCallback(() => {
    setHeld((was) => (was.newer === null ? was : { ...was, next: was.newer, newer: null }))
  }, [])
  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const mine = held.owner === owner ? held : { owner, ...NONE }
  return { ...mine, error, retry, promote, showNewer }
}
