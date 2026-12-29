// Derives the listed files, their order, the file in view and the look-first list for ReviewWorkspace.

import { useMemo } from "react"
import type { Comment } from "../api.ts"
import { type CodeChange, generatedCount, listedFiles } from "./code-change.ts"
import type { LineNote } from "./line-notes.ts"
import type { ReadingMode } from "./reading.ts"
import type { ChoiceState } from "./useWorkspaceViewer.ts"
import { deriveFeedbackMaps, resolveSelection } from "./workspace-files-model.ts"

const NO_NOTES: readonly LineNote[] = []

export function useWorkspaceFiles(params: {
  view: CodeChange
  comments: readonly Comment[]
  notes: readonly LineNote[] | undefined
  deciding: boolean
  oneFile: boolean
  generated: boolean
  initialFile: string | null
  explicit: ChoiceState | null
  mode: ReadingMode
  versionChoice: { path: string; stamp: string } | null
}) {
  const {
    view,
    comments,
    notes = NO_NOTES,
    deciding,
    oneFile,
    generated,
    initialFile,
    explicit,
    mode,
    versionChoice,
  } = params
  const order = useMemo(() => listedFiles(view, generated), [view, generated])
  const selection = useMemo(
    () => resolveSelection({ order, initialFile, explicit, oneFile, mode, versionChoice }),
    [order, initialFile, explicit, oneFile, mode, versionChoice],
  )
  const feedback = useMemo(
    () => deriveFeedbackMaps(comments, notes, selection.allParts, { files: order, deciding }),
    [comments, notes, selection.allParts, order, deciding],
  )
  const filesByPath = useMemo(() => new Map(order.map((f) => [f.path, f])), [order])
  return { order, generated: generatedCount(view), filesByPath, ...selection, ...feedback }
}
