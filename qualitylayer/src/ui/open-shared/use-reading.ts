// Reading what somebody shared, from a link or a file: Open shared and New task both do it, and both
// show the same states. Nothing is written here.

import { useCallback, useEffect, useRef, useState } from "react"
import { NOT_A_LINK, sharedIn } from "../../core/share/link.ts"
import type { SharePreview } from "../../core/share/types.ts"
import { openSharedApi, shareReason } from "../api-share.ts"
import { shareProblem } from "../share-words.ts"

/** A link counts once the typing pauses; a text that is none is told a little later. */
const LINK_MS = 300
const OTHER_MS = 900
const LATE = "Reading this page took too long. Check your connection, then try again."

export type SharedSource = { link: string; password?: string } | { file: File }

export type Reading =
  | { at: "none" }
  | { at: "reading" }
  /** The link asks for a password; `wrong` when the one given is not it. */
  | { at: "locked"; wrong: boolean }
  /** `again` where trying once more can help. */
  | { at: "failed"; message: string; again: boolean }
  | { at: "read"; preview: SharePreview }

export type OpenSharedApi = typeof openSharedApi

const NONE: Reading = { at: "none" }
const AGAIN = new Set(["offline", "busy", "expired"])

function failedReading(cause: unknown): Reading {
  const reason = shareReason(cause)
  if (reason === "password") return { at: "locked", wrong: false }
  if (reason === "wrong_password") return { at: "locked", wrong: true }
  const again = reason === null || AGAIN.has(reason)
  return { at: "failed", message: shareProblem(cause, LATE), again }
}

const look = (api: OpenSharedApi, source: SharedSource, signal: AbortSignal) =>
  "file" in source
    ? api.lookAtFile(source.file, signal)
    : api.lookAtLink(source.link, source.password, signal)

/** A page that was read before, and where it came from. */
export type ReadBefore = { source: SharedSource; preview: SharePreview }

export function useReading(api: OpenSharedApi = openSharedApi, before?: ReadBefore) {
  const [reading, setReading] = useState<Reading>(
    before ? { at: "read", preview: before.preview } : NONE,
  )
  const [source, setSource] = useState<SharedSource | null>(before?.source ?? null)
  const current = useRef<AbortController | null>(null)
  const fromFile = useRef(before !== undefined && "file" in before.source)
  useEffect(() => () => current.current?.abort(), [])

  const clear = useCallback(() => {
    current.current?.abort()
    setSource(null)
    setReading(NONE)
  }, [])
  /** The field changed: what a link gave goes, a chosen file stays. */
  const leaveLink = useCallback(() => {
    if (!fromFile.current) clear()
  }, [clear])

  const read = useCallback(
    async (next: SharedSource): Promise<SharePreview | null> => {
      current.current?.abort()
      const stop = new AbortController()
      current.current = stop
      fromFile.current = "file" in next
      setSource(next)
      setReading({ at: "reading" })
      try {
        const preview = await look(api, next, stop.signal)
        if (stop.signal.aborted) return null
        setReading({ at: "read", preview })
        return preview
      } catch (cause) {
        if (!stop.signal.aborted) setReading(failedReading(cause))
        return null
      }
    },
    [api],
  )

  const refuse = useCallback(
    (message: string) => setReading({ at: "failed", message, again: false }),
    [],
  )
  return { reading, source, read, clear, leaveLink, refuse }
}

export type SharedReading = ReturnType<typeof useReading>

/**
 * Reads the link in a field once the typing pauses. `strict` says so when a text holds none; New
 * task's request may hold any words. `known`: the link that stands there first was read already.
 */
export function useLinkField(
  text: string,
  { read, leaveLink, refuse }: Pick<SharedReading, "read" | "leaveLink" | "refuse">,
  {
    strict,
    enabled = true,
    known = false,
  }: { strict: boolean; enabled?: boolean; known?: boolean },
) {
  const found = enabled ? sharedIn(text) : null
  const key = found === null ? null : JSON.stringify([found.link, found.password ?? ""])
  const other = strict && key === null && text.trim() !== ""
  const knownKey = useRef(known ? key : null)
  useEffect(() => {
    if (key === null && !other) return
    if (key !== null && key === knownKey.current) return leaveLink
    knownKey.current = null
    const timer = setTimeout(
      () => {
        if (key === null) return refuse(NOT_A_LINK)
        const [link = "", password] = JSON.parse(key) as string[]
        void read({ link, ...(password ? { password } : {}) })
      },
      key === null ? OTHER_MS : LINK_MS,
    )
    return () => {
      clearTimeout(timer)
      leaveLink()
    }
  }, [key, other, read, leaveLink, refuse])
}
