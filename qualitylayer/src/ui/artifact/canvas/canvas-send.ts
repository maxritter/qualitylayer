// Saving a change to the canvas, and what the person sees after it.

import type {
  CanvasDocument,
  CanvasOperation,
  Placement,
} from "../../../core/artifact/canvas-types.ts"
import { artifactCanvas } from "../../api-artifacts.ts"
import type { ArtifactManager } from "../artifact-manager.ts"
import { sourceRevision, viewRevision } from "./canvas-revision.ts"

export type Recovery = Extract<CanvasOperation, { kind: "recover" }>
export type SendCanvas = (op: CanvasOperation) => Promise<void>

type Sender = {
  manager: ArtifactManager
  doc: CanvasDocument
  active: Placement
  busy: boolean
  setBusy: (busy: boolean) => void
  setError: (message: string) => void
  setDoc: (doc: CanvasDocument) => void
  /** Keeps a text the changed design no longer takes, or lets it go. */
  keepEdit: (edit: Recovery | undefined) => void
  select: (frame: Placement) => void
  /** Shows the views side by side, at the size that fits. */
  showDesign: () => void
  close: () => void
}

/** The changes that put one more view on the canvas. */
const ADDS_VIEW: readonly CanvasOperation["kind"][] = ["place", "fork", "note", "recover"]

/** The view a change starts from. */
function startOf(op: CanvasOperation, active: Placement) {
  if ("from" in op) return op.from
  return "frame" in op ? op.frame : active.id
}

/** Saves the change against the version the person saw; a recovered text goes to the version of now. */
async function save(
  { manager: { where, file }, doc }: Sender,
  op: CanvasOperation,
  { origin, seen }: { origin: Placement | undefined; seen: string },
) {
  const recovers = op.kind === "recover"
  const latest = recovers ? await artifactCanvas(where, file) : doc
  return artifactCanvas(where, file, {
    ...op,
    expected: latest.revision,
    sourceRevision: recovers && origin ? sourceRevision(latest, origin) : seen,
  })
}

/** Selects the view a change made, or another one when the active view is gone. */
function showResult(
  { active, select, showDesign }: Sender,
  op: CanvasOperation,
  { frames }: CanvasDocument,
) {
  if (ADDS_VIEW.includes(op.kind)) {
    const created = frames.at(-1)
    if (created) select(created)
    showDesign()
  } else if (!frames.some((f) => f.id === active.id) && frames[0]) select(frames[0])
}

function settle(sender: Sender, op: CanvasOperation, next: CanvasDocument) {
  const { manager, doc, setDoc, keepEdit, close } = sender
  setDoc(next)
  if (op.kind === "recover" || op.kind === "edit") keepEdit(undefined)
  if (op.kind === "adopt") {
    // The page shows what changed, with Undo, as after an agent's edit.
    manager.onChanged(manager.file)
    close()
    return
  }
  showResult(sender, op, next)
  if (next.sourceRevision !== doc.sourceRevision) manager.onChanged(manager.file)
}

export function canvasSender(sender: Sender): SendCanvas {
  const { manager, doc, active, busy, setBusy, setError, keepEdit } = sender
  return async (op) => {
    if (busy || manager.readOnly) return
    const start = startOf(op, active)
    const origin = doc.frames.find((f) => f.id === start)
    const seen = viewRevision(doc, origin ?? active)
    setError("")
    setBusy(true)
    try {
      settle(sender, op, await save(sender, op, { origin, seen }))
    } catch (e) {
      if (op.kind === "edit") keepEdit({ ...op, kind: "recover", revision: seen })
      setError(e instanceof Error ? e.message : "Could not save this view.")
    } finally {
      setBusy(false)
    }
  }
}
