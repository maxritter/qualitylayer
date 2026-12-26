import { useEffect } from "react"
import { CanvasOpening } from "./CanvasOpening.tsx"
import { CanvasWorkspace } from "./CanvasWorkspace.tsx"
import { type CanvasProps, useWorkspaceState } from "./canvas-workspace.ts"
import { useCanvasAgent } from "./use-canvas-agent.ts"
import { useCanvasDocument, useCanvasRead } from "./use-canvas-document.ts"
import { useCanvasSelection } from "./use-canvas-selection.ts"
import "./bar.css"
import "./canvas.css"

export type { CanvasMode } from "./canvas-view.ts"

export function DesignCanvas(page: CanvasProps) {
  const { manager, html, view, mode, change, onCount, onTarget } = page
  const {
    file,
    where: { id, scope },
  } = manager
  const canvas = useCanvasDocument(view, onCount)
  const { doc } = canvas
  const work = useWorkspaceState()
  const selection = useCanvasSelection(doc, view, JSON.stringify(["canvas", scope, id, file]))
  const { active } = selection
  const source = doc?.variations.find((v) => v.id === active?.source)?.html ?? html
  useCanvasRead({ scope, id, file }, canvas)
  useEffect(() => {
    if (active && !active.note)
      onTarget({ html: source, section: active.section, state: active.state, width: active.width })
  }, [active, source, onTarget])
  const agent = useCanvasAgent({
    ...{ manager, html, canvas },
    busy: work.busy,
    previewing: mode === "preview",
    show: (frame, element) => {
      selection.select(frame)
      selection.setElement(element)
      change("design")
      work.setZoom(0)
    },
  })
  if (!doc || !active)
    return <CanvasOpening error={canvas.error} back={() => change(null)} retry={canvas.retry} />
  return <CanvasWorkspace {...{ page, doc, active, canvas, selection, work, agent }} />
}
