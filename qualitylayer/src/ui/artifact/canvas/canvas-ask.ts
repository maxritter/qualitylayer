// Asking the page's agent from the canvas: about the active view, what was attached, or a new variation.

import type { CanvasElement } from "../../../core/artifact/canvas-source.ts"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { canvasRequest, withTarget } from "./canvas-request.ts"
import { viewRevision } from "./canvas-revision.ts"
import { viewLabel } from "./canvas-view.ts"
import type { Workspace } from "./canvas-workspace.ts"
import { newVariation } from "./FirstVariation.tsx"
import type { AskCanvas } from "./InspectorActions.tsx"

/** The active view, with the element selected in it, as a request names it. */
function activeTarget({ doc, active, selection }: Workspace, elements: readonly CanvasElement[]) {
  const { element } = selection
  const text = elements.find((e) => e.id === element)?.text
  return {
    label: viewLabel(active, text).slice(0, 100),
    frame: active.id,
    source: active.source,
    sourceRevision: viewRevision(doc, active),
    ...(element ? { element } : {}),
  }
}

export function canvasAsk(workspace: Workspace, elements: readonly CanvasElement[]) {
  const { page, doc, active, canvas, work } = workspace
  const { ask, manager } = page
  const { attachments, setAttachments } = work
  const target = activeTarget(workspace, elements)
  const revision = (f: Placement) => viewRevision(doc, f)
  const attach = () => setAttachments((items) => withTarget(items, target))
  if (!ask) return { attach }

  /** What was attached, and the view to start from unless one of its parts is attached already. */
  const included = (base?: Placement) => {
    if (!base || attachments.some((t) => t.frame === base.id)) return attachments
    const { id: frame, name: label, source } = base
    return [...attachments, { frame, label, source, sourceRevision: revision(base) }]
  }
  const request: AskCanvas = (text, anchor, base) => {
    // A canvas to look at takes no assignment: the words name the view, and the agent drafts.
    if (manager.readOnly) return ask(text, anchor)
    const { where, file } = manager
    const assigned = canvasRequest(doc, withTarget(included(base), target), revision, {
      scope: where.scope,
      owner: where.id,
      file,
    })
    if (assigned) ask(text, anchor, assigned)
    else canvas.setError("An attached view changed. Remove it and select the current version.")
  }
  const askForVariation = (anchor: DOMRect) => request(newVariation(active), anchor, active)
  return { attach, request, askForVariation }
}
