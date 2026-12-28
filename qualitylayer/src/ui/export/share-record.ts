// What this computer's records say of a page's sharing, for all who show it: one read for a page that
// is open, and one more for all of them after a share, a deletion or a new version of the page.

import { useEffect, useState } from "react"
import { type SharePlace, shareApi } from "../api-share.ts"
import { sharedValue } from "../hooks.ts"

export type ShareRecord = Awaited<ReturnType<typeof shareApi.received>>
type Listener = (said: ShareRecord) => void
type Entry = {
  said: ShareRecord | null
  version: string | undefined
  listeners: Set<Listener>
  stop: AbortController
}

const open = new Map<string, Entry>()
const changes = sharedValue(0)

/** A link was made or deleted. */
export const linksChanged = (): void => changes.set(changes.get() + 1)

function read(of: string, entry: Entry): void {
  entry.stop.abort()
  const stop = new AbortController()
  entry.stop = stop
  shareApi.received(JSON.parse(of) as SharePlace, stop.signal).then(
    (said) => {
      if (stop.signal.aborted) return
      entry.said = said
      for (const listener of entry.listeners) listener(said)
    },
    // The page is there without it; the Share card tells of a problem when it is opened.
    () => undefined,
  )
}

function opened(of: string): Entry {
  const entry = {
    ...{ said: null, version: undefined, listeners: new Set<Listener>() },
    stop: new AbortController(),
  }
  open.set(of, entry)
  read(of, entry)
  return entry
}

/** Joins those who show this page; the last to leave ends its read. */
function join(of: string, version: string | undefined, listener: Listener): () => void {
  const entry = open.get(of) ?? opened(of)
  entry.listeners.add(listener)
  const newer = entry.version !== undefined && version !== undefined && version !== entry.version
  entry.version = version ?? entry.version
  if (newer) read(of, entry)
  else if (entry.said !== null) listener(entry.said)
  return () => {
    entry.listeners.delete(listener)
    if (entry.listeners.size > 0) return
    entry.stop.abort()
    if (open.get(of) === entry) open.delete(of)
  }
}

/** The record of a page, null until it was read. `version`: the page as it stands, where that is known. */
export function useShareRecord(place: SharePlace | null, version?: string): ShareRecord | null {
  const [known, setKnown] = useState<{ of: string; said: ShareRecord } | null>(null)
  const change = changes.use()
  const of = place === null ? null : JSON.stringify(place)
  // biome-ignore lint/correctness/useExhaustiveDependencies: a changed link is read anew, once for all
  useEffect(() => {
    if (of === null) return
    return join(of, version, (said) => setKnown({ of, said }))
  }, [of, version, change])
  return known?.of === of ? known.said : null
}
