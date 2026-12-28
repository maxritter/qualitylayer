// Reads a stop's page and holds what the person looks at. A new version takes its place by itself while
// they are at the top; once they scrolled or are writing a comment it waits until they ask for it, so
// nothing moves under their eyes. The new version is laid out unseen first: the page never blinks.

import { useCallback, useEffect, useRef, useState } from "react"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import type { PageMade } from "../../artifact/edit/page-edit-queue.ts"

import {
  adopted,
  arrive,
  asked,
  type DrawnVersion,
  type Held,
  heldBy,
  NONE,
  promoted,
  returned,
  spoiled,
} from "./page-versions.ts"

type Host = Pick<ArtifactHostValue, "load" | "identity" | "cache">

/** Reads the page that shows now again, by whose it is. */
const showing = new Map<string, () => void>()

/**
 * Whether the person left before a save came back: null while they are here, else what makes the page
 * they opened since read again.
 */
function useShowing(owner: string, readAgain: () => void) {
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    showing.set(owner, readAgain)
    return () => {
      gone.current = true
      if (showing.get(owner) === readAgain) showing.delete(owner)
    }
  }, [owner, readAgain])
  return useCallback(
    () => (gone.current ? (showing.get(owner) ?? (() => undefined)) : null),
    [owner],
  )
}

/**
 * Opened again, the page starts from what is remembered: the person's words, not those before. A save
 * that came back after they left may be older than another one, so nothing is remembered then.
 */
function remember({ cache }: Host, file: string, html: string, readAgain: (() => void) | null) {
  if (readAgain === null) cache?.write(file, html)
  else {
    cache?.outdate(file)
    readAgain()
  }
}

const wordsOf = (cause: unknown) => (cause instanceof Error ? cause.message : String(cause))

/** One read of the page; the function it gives back makes its answer count for nothing. */
function readPage(
  page: Promise<string>,
  on: { got: (html: string) => void; failed: (words: string) => void },
): () => void {
  let live = true
  page.then(
    (html) => {
      if (live) on.got(html)
    },
    (cause: unknown) => {
      if (live) on.failed(wordsOf(cause))
    },
  )
  return () => {
    live = false
  }
}

export function useDrawnPage({
  host,
  file,
  signal,
  isReading,
  isWriting = isReading,
}: {
  host: Host
  file: string
  /** Changes with the page's revision and with the results QualityLayer fills in. */
  signal: string
  /** Whether the person is past the top of the page or writing on it, asked when a version lands. */
  isReading: () => boolean
  /** Whether they are writing a comment or changing the page: nothing takes its place then. */
  isWriting?: () => boolean
}) {
  const owner = `${host.identity ?? ""}:${file}`
  const count = useRef(0)
  const [held, setHeld] = useState<Held>(() => {
    const warm = host.cache?.read(file)?.text
    return { owner, ...NONE, shown: warm === undefined ? null : { n: 0, file, html: warm } }
  })
  const [error, setError] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** How often the person changed the page here. */
  const own = useRef(0)
  /** The read that is asked for, and the last one that came back. */
  const asking = `${owner}\n${signal}\n${attempt}`
  const [answered, setAnswered] = useState<string | null>(null)
  const ownVersion = useCallback(
    (html: string): DrawnVersion => {
      own.current += 1
      count.current += 1
      return { n: count.current, file, html }
    },
    [file],
  )
  const latest = useRef({ host, isReading, isWriting })
  latest.current = { host, isReading, isWriting }
  /** The next read holds words of theirs that were saved after they left. */
  const savedSince = useRef(false)

  const land = (html: string) => {
    count.current += 1
    const version = { n: count.current, file, html }
    const theirs = savedSince.current && !latest.current.isWriting()
    savedSince.current = false
    const busy = latest.current.isReading()
    setHeld((was) =>
      theirs ? returned(heldBy(was, owner), version) : arrive(heldBy(was, owner), version, busy),
    )
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: the signal and a retry are what read again
  useEffect(() => {
    setError(null)
    const before = own.current
    return readPage(latest.current.host.load(file), {
      got: (html) => {
        setAnswered(asking)
        // The person typed on while this was read: what stood there before their words is late.
        if (own.current === before) land(html)
      },
      failed: (words) => {
        setAnswered(asking)
        setError(words)
      },
    })
  }, [owner, file, signal, attempt])

  const retry = useCallback(() => setAttempt((n) => n + 1), [])
  const readSaved = useCallback(() => {
    savedSince.current = true
    retry()
  }, [retry])
  const openedSince = useShowing(owner, readSaved)
  /** Opened again before a change is saved, the page is read, not remembered. */
  const changing = useCallback(() => latest.current.host.cache?.outdate(file), [file])

  const promote = useCallback((n: number) => {
    const reading = latest.current.isReading()
    setHeld((was) => promoted(was, n, reading))
  }, [])
  const showNewer = useCallback(() => setHeld(asked), [])
  const adopt = useCallback(
    (html: string, made: PageMade) => {
      const version = ownVersion(html)
      remember(latest.current.host, file, html, openedSince())
      const reading = latest.current.isReading()
      setHeld((was) => (was.owner === owner ? adopted(was, version, { ...made, reading }) : was))
    },
    [owner, file, ownVersion, openedSince],
  )
  /** A change did not reach the page. */
  const unsaved = useCallback(
    (frame?: number) => {
      setHeld((was) => spoiled(was, frame))
      retry()
    },
    [retry],
  )
  const now = heldBy(held, owner)
  /** The newest version stands on the screen: nothing is read, laid out or waiting. */
  const settled = answered === asking && now.next === null && now.newer === null
  return { ...now, error, retry, promote, showNewer, changing, adopt, unsaved, settled }
}
