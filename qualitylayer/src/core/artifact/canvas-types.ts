import type { CanvasScreen } from "./canvas-source.ts"

export type Placement = {
  id: string
  source: string
  page: string
  name: string
  x: number
  y: number
  width: number
  height: number
  theme: "light" | "dark"
  /** Nobody picked `theme` yet: the canvas shows this view in the theme the viewer is in. */
  followsTheme?: true
  section?: string
  state?: string
  group?: string
  reference?: string
  note?: string
  image?: string
}
export type CanvasLink = { frame: string; element: string; target: string }
export type CanvasLayout = { frames: Placement[]; links: CanvasLink[]; pages: string[] }
export type Variation = {
  id: string
  html: string
  revision: string
  screens?: CanvasScreen[]
  basedOn: string
  canUndo?: boolean
  canRedo?: boolean
}
export type CanvasDocument = CanvasLayout & {
  version: 1
  revision: string
  sourceRevision: string
  screens: CanvasScreen[]
  variations: Variation[]
  /** Whether the last change, to the layout or a text, can be reversed or made again. */
  canUndo?: boolean
  canRedo?: boolean
}
export type CanvasOperation =
  | {
      kind: "place" | "fork"
      reference?: string
      from: string
      section?: string
      state?: string
      page?: string
    }
  | { kind: "recover"; frame: string; element: string; text: string; revision: string }
  | { kind: "remove"; frame: string }
  | { kind: "undoEdit" | "redoEdit"; frame: string }
  | { kind: "align"; frames: string[]; edge: "left" | "top" }
  | { kind: "order"; frame: string; direction: "front" | "back" }
  | { kind: "move"; frames: string[]; dx: number; dy: number }
  | { kind: "resize"; frame: string; width: number; height: number }
  | { kind: "rename" | "group" | "page"; frame: string; value: string }
  | { kind: "theme"; frame: string; value: "light" | "dark" }
  | { kind: "note"; text: string; page?: string; image?: string }
  | { kind: "link"; frame: string; element: string; target: string }
  | {
      kind: "style"
      frame: string
      element: string
      property: "text-align" | "margin-top"
      value: string
    }
  | { kind: "edit"; frame: string; element: string; text: string }
  /** Take in the variation's own copy, as the agent edited it. */
  | { kind: "save"; frame: string }
  /** Make the variation the page. The page as it was stays in its history, one Undo away. */
  | { kind: "adopt"; frame: string }
  /** The layout's own history: what an assigned agent may step through. */
  | { kind: "undo" | "redo" }
  /** The person's Undo and Redo: the last change, to the layout or a text. */
  | { kind: "undoLast" | "redoLast" }
