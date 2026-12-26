// What the open canvas works with: the page it belongs to, its saved views, and what the person has open.

import { useRef, useState } from "react"
import type { CanvasRequest } from "../../../core/artifact/canvas-authority.ts"
import type { CanvasDocument, Placement } from "../../../core/artifact/canvas-types.ts"
import type { ArtifactPageInfo } from "../../../core/artifact/format.ts"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import type { ArtifactLayout } from "../ArtifactPageFrame.tsx"
import type { Recovery } from "./canvas-send.ts"
import type { CanvasMode, CanvasView } from "./canvas-view.ts"
import type { PreviewInputs } from "./preview-inputs.ts"
import type { useCanvasAgent } from "./use-canvas-agent.ts"
import type { OpenDocument } from "./use-canvas-document.ts"
import type { CanvasSelection } from "./use-canvas-selection.ts"

export type CanvasProps = {
  pages: readonly ArtifactPageInfo[]
  openSourcePage: (file: string) => void
  manager: ArtifactManager
  html: string
  layout: ArtifactLayout | null
  /** What Focus showed: its state and theme carry over. */
  view: CanvasView
  mode: CanvasMode
  change: (mode: CanvasMode | null) => void
  /** How many variations the page has now, for the switch above. */
  onCount: (count: number) => void
  ask?: (text: string, anchor: DOMRect, canvas?: CanvasRequest) => void
  onPage: (page: string, section?: string) => void
  onTarget: (target: { html: string; section?: string; state?: string; width: number }) => void
}

export type Workspace = {
  page: CanvasProps
  doc: CanvasDocument
  active: Placement
  canvas: OpenDocument
  selection: CanvasSelection
  work: WorkspaceState
  agent: ReturnType<typeof useCanvasAgent>
}

export type WorkspaceState = ReturnType<typeof useWorkspaceState>

/** A click landed on a part the page draws itself: a way on, not a failure to reload from. */
export const PICK_ELEMENT =
  "Choose the exact element in the inspector or use Annotate to ask for a change."

/** What the person has open, typed or attached; it stays while they switch between the canvas' views. */
export function useWorkspaceState() {
  const [conflict, keepEdit] = useState<Recovery>()
  const [attachments, setAttachments] = useState<CanvasRequest["targets"]>([])
  const [returnMode, setReturnMode] = useState<"map" | "links">("map")
  const [note, setNote] = useState(false)
  const [query, setQuery] = useState("")
  const [wasPreview, setWasPreview] = useState(false)
  const [zoom, setZoom] = useState(0)
  const [busy, setBusy] = useState(false)
  const scroll = useRef(0)
  const scaleRef = useRef(1)
  const inputs = useRef<PreviewInputs>(new Map())
  return {
    ...{ conflict, keepEdit, attachments, setAttachments, returnMode, setReturnMode },
    ...{ note, setNote, query, setQuery, wasPreview, setWasPreview, zoom, setZoom },
    ...{ busy, setBusy, scroll, scaleRef, inputs },
  }
}
