// The canvas as it is saved: read when it opens, on Reload, and when the page or its agent moved on.

import { useEffect, useMemo, useRef, useState } from "react"
import type { CanvasDocument } from "../../../core/artifact/canvas-types.ts"
import type { ArtifactWhere } from "../../api.ts"
import { artifactCanvas } from "../../api-artifacts.ts"
import { type CanvasView, viewed } from "./canvas-view.ts"
import { PictureCache } from "./picture-cache.ts"

/** The page whose canvas this is. */
export type CanvasPage = ArtifactWhere & { file: string }
export type OpenDocument = ReturnType<typeof useCanvasDocument>

/** What the person reads when the canvas could not follow a change. */
export const REFRESH_FOR_AGENT = "Refresh the workspace to see the agent’s change."

/** Reads the canvas. What it returns stops the answer from being used, as an effect's cleanup. */
function readCanvas(
  { file, ...where }: CanvasPage,
  onRead: (doc: CanvasDocument) => void,
  onFail: (error: Error) => void,
) {
  let alive = true
  void artifactCanvas(where, file).then(
    (doc) => {
      if (alive) onRead(doc)
    },
    (error) => {
      if (alive) onFail(error)
    },
  )
  return () => {
    alive = false
  }
}

export function useCanvasDocument(view: CanvasView, onCount: (count: number) => void) {
  const [saved, setDoc] = useState<CanvasDocument>()
  const doc = useMemo(() => (saved ? viewed(saved, view) : undefined), [saved, view])
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)
  const cache = useRef(new PictureCache())
  const count = saved?.variations.length
  useEffect(() => {
    if (count !== undefined) onCount(count)
  }, [count, onCount])
  return { doc, setDoc, error, setError, attempt, retry: () => setAttempt((i) => i + 1), cache }
}

/** Reads the canvas when it opens and each time the person asks for it again. */
export function useCanvasRead(
  { scope, id, file }: CanvasPage,
  { attempt, cache, setDoc, setError }: OpenDocument,
) {
  useEffect(() => {
    if (attempt > 0) cache.current.clear()
    setError("")
    return readCanvas({ scope, id, file }, setDoc, (e) => setError(e.message))
  }, [id, scope, file, attempt, cache, setDoc, setError])
}

/** The page or the agent's work on the canvas moved on: read it again, and leave the view the person has. */
export function useCanvasReread(
  { scope, id, file }: CanvasPage,
  { setDoc, setError }: OpenDocument,
  { html, agentAt, busy }: { html: string; agentAt: number; busy: boolean },
) {
  const readAt = useRef({ html, agentAt })
  useEffect(() => {
    if (busy || (readAt.current.html === html && readAt.current.agentAt === agentAt)) return
    readAt.current = { html, agentAt }
    return readCanvas({ scope, id, file }, setDoc, () => setError(REFRESH_FOR_AGENT))
  }, [html, agentAt, busy, scope, id, file, setDoc, setError])
}
