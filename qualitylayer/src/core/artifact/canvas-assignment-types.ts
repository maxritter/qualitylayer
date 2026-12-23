export type CanvasTarget = {
  frame: string
  source: string
  sourceRevision: string
  element?: string
  label?: string
}
export type CanvasAddress = { scope: "task" | "project"; owner: string; file: string }
export type CanvasReference = { frame: string; sourceRevision?: string; label?: string }
export type CanvasRequest = CanvasAddress & {
  layoutRevision: string
  targets: readonly CanvasTarget[]
  references?: readonly CanvasReference[]
}
export type CanvasPending = { request: CanvasRequest; hash: string; after: number; at: number }
export type CanvasAssignment = CanvasRequest & {
  generation: number
  session: string
  sequence: number
  at: number
  /**
   * The person asked the artifact's own agent in words, with nothing selected: it may add variations
   * from any view and edit the ones this conversation made, and nothing the person arranged.
   */
  own?: true
  layoutUndo?: number
  layoutRedo?: number
  edits?: Record<string, { undo: number; redo: number }>
}
export type CanvasPoint = CanvasAddress & {
  frame: string
  sourceRevision: string
  element?: string
  generation: number
  sequence: number
  at: number
}
