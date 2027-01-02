// The agent at work on the canvas: which session it is, and following it to the view it changed.

import { useEffect, useRef } from "react"
import { sameCanvas } from "../../../core/artifact/canvas-assignment.ts"
import type { CanvasPoint } from "../../../core/artifact/canvas-assignment-types.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"
import { artifactCanvas } from "../../api-artifacts.ts"
import { artifactRunFor } from "../../app-runs.ts"
import { useOptionalRuns } from "../../run-context.tsx"
import { taskAgentRuns } from "../../runs-api.ts"
import type { ArtifactManager } from "../artifact-manager.ts"
import { sourceRevision } from "./canvas-revision.ts"
import {
  type CanvasPage,
  type OpenDocument,
  REFRESH_FOR_AGENT,
  useCanvasReread,
} from "./use-canvas-document.ts"
import { useCanvasFollow } from "./use-canvas-follow.ts"

type Agent = {
  manager: ArtifactManager
  html: string
  canvas: OpenDocument
  busy: boolean
  previewing: boolean
  /** Goes to the view, and to the element in it, that the agent changed. */
  show: (frame: Placement, element?: string) => void
}

function useCanvasRun({ scope, id, file }: CanvasPage) {
  const runs = useOptionalRuns()?.runs ?? []
  return scope === "task"
    ? taskAgentRuns(runs, id).find((r) => r.status === "running")
    : artifactRunFor(runs, { scope, id, file })
}

/** The view the agent points at, while it still shows the version the agent changed. */
function pointedView(latest: CanvasDocument, point: CanvasPoint, frame: string) {
  const target = latest.frames.find((f) => f.id === frame)
  if (!target || target.note) return undefined
  return sourceRevision(latest, target) === point.sourceRevision ? target : undefined
}

/** Reads the canvas anew for a point and shows it; `pending` holds the one request under way. */
function usePointReader({ manager, canvas, show }: Pick<Agent, "manager" | "canvas" | "show">) {
  const pending = useRef<AbortController | null>(null)
  const read = (doc: CanvasDocument, point: CanvasPoint, frame: string, element?: string) => {
    pending.current?.abort()
    const request = new AbortController()
    pending.current = request
    void artifactCanvas(manager.where, manager.file)
      .then((latest) => {
        if (request.signal.aborted) return
        const target = pointedView(latest, point, frame)
        if (!target) return
        if (doc.sourceRevision !== latest.sourceRevision) manager.onChanged(manager.file)
        canvas.setDoc(latest)
        show(target, element)
      })
      .catch(() => {
        if (!request.signal.aborted) canvas.setError(REFRESH_FOR_AGENT)
      })
  }
  return { pending, read }
}

export function useCanvasAgent({ manager, html, canvas, busy, previewing, show }: Agent) {
  const {
    file,
    where: { scope, id },
  } = manager
  const page = { scope, id, file }
  const address = { scope, owner: id, file }
  const run = useCanvasRun(page)
  const { pending, read } = usePointReader({ manager, canvas, show })
  const point = run?.canvasPoint
  const held = busy || previewing
  const follow = useCanvasFollow({
    address,
    point,
    recipient: run?.id,
    select: (frame, element) => {
      if (canvas.doc && point && !held) read(canvas.doc, point, frame, element)
    },
  })
  const agentAt = point && sameCanvas(point, address) ? point.at : 0
  useCanvasReread(page, canvas, { html, agentAt, busy })
  useEffect(() => {
    if (!follow.following || held) pending.current?.abort()
  }, [follow.following, held, pending])
  const running = run?.status === "running"
  const recipientKey = running ? `${run.id}-${run.generation}` : null
  const priorRecipient = useRef(recipientKey)
  useEffect(() => {
    if (priorRecipient.current !== recipientKey) follow.cancel()
    priorRecipient.current = recipientKey
    return () => pending.current?.abort()
  }, [recipientKey, follow.cancel, pending])
  return { follow, running }
}
