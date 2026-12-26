// Going from one view of the canvas to another: into Preview, back, and between the four modes.

import type { CanvasScreen } from "../../../core/artifact/canvas-source.ts"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import type { SendCanvas } from "./canvas-send.ts"
import { type CanvasMode, sameView } from "./canvas-view.ts"
import { PICK_ELEMENT, type Workspace } from "./canvas-workspace.ts"

export type CanvasMoves = ReturnType<typeof canvasMoves>

/**
 * Side by side needs a place for what was open: selects the view that shows it already, or makes one.
 * True while a new one is being made, which then opens Side by side itself.
 */
function placesFocus(
  { page, doc, active, selection }: Workspace,
  focus: Placement,
  send: SendCanvas,
) {
  const existing = doc.frames.find((f) => sameView(f, focus, page.view.first))
  const places = !existing && !page.manager.readOnly
  if (places)
    void send({ kind: "place", from: focus.id, section: focus.section, state: focus.state })
  else selection.select(existing ?? active)
  return places
}

export function canvasMoves(workspace: Workspace, send: SendCanvas) {
  const { page, canvas, selection, work } = workspace
  const { mode, change } = page
  const { focus, setFocus, setElement, select } = selection
  return {
    /** Opens a part or state from the map in Preview, without a place on the canvas. */
    open: (screen: CanvasScreen, f: Placement) => {
      work.setReturnMode(mode === "links" ? "links" : "map")
      setFocus({ ...f, state: screen.state, section: screen.id })
      setElement(undefined)
      change("preview")
    },
    go: (f: Placement) => {
      select(f)
      change("preview")
    },
    back: () => {
      if (focus) setFocus(undefined)
      change(focus ? work.returnMode : null)
    },
    switchMode: (value: CanvasMode) => {
      if (value === mode) return
      if (canvas.error === PICK_ELEMENT) canvas.setError("")
      work.setWasPreview(mode === "preview")
      if (focus && value === "design" && placesFocus(workspace, focus, send)) return
      setFocus(undefined)
      change(value)
    },
  }
}
