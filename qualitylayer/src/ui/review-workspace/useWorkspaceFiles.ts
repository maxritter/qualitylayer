// Derives filtered file groups, active order, slices, and look-first lists for ReviewWorkspace.

import { useMemo } from "react"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type { Comment } from "../api.ts"
import type { ReviewFileGroups } from "../timeline/Walkthrough.tsx"
import { factsOf, titlesOf } from "./details.ts"
import type { LineNote } from "./line-notes.ts"
import type { ReadingMode } from "./ReadingControls.tsx"
import type { ChoiceState } from "./useWorkspaceViewer.ts"
import {
  deriveFeedbackMaps,
  resolveActiveSlice,
  resolveSelection,
  roundFileFilter,
  uniqueFilesFromGroups,
} from "./workspace-files-model.ts"
import { type Folds, filesOf, foldCounts } from "./workspace-model.ts"

const NO_NOTES: readonly LineNote[] = []

export function useWorkspaceFiles(params: {
  view: ReviewFileGroups & Pick<Partial<Walkthrough>, "columns" | "rounds">
  comments: readonly Comment[]
  notes: readonly LineNote[] | undefined
  deciding: boolean
  oneFile: boolean
  folds: Folds
  sinceRound: string | null
  activeSlice: number | null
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
    folds,
    sinceRound,
    activeSlice,
    initialFile,
    explicit,
    mode,
    versionChoice,
  } = params
  const { groups: rawGroups, order: rawOrder } = useMemo(() => filesOf(view, folds), [view, folds])
  const roundFilter = useMemo(
    () => roundFileFilter(sinceRound, view.rounds),
    [sinceRound, view.rounds],
  )
  const groups = useMemo(
    () =>
      rawGroups
        .map((g) => ({
          ...g,
          files: roundFilter ? g.files.filter((f) => roundFilter.has(f.path)) : g.files,
        }))
        .filter((g) => g.files.length > 0),
    [rawGroups, roundFilter],
  )
  const order = useMemo(
    () =>
      uniqueFilesFromGroups(
        activeSlice === null ? groups : groups.filter((g) => g.n === activeSlice),
      ),
    [groups, activeSlice],
  )
  const allReadableOrder = useMemo(
    () => (roundFilter ? rawOrder.filter((f) => roundFilter.has(f.path)) : rawOrder),
    [rawOrder, roundFilter],
  )
  const folded = useMemo(() => foldCounts(view), [view])
  const facts = useMemo(() => factsOf(view), [view])
  const titles = useMemo(() => titlesOf(view), [view])
  const selection = useMemo(
    () =>
      resolveSelection({
        order,
        initialFile,
        explicit,
        oneFile,
        sinceRound,
        activeSlice,
        mode,
        versionChoice,
      }),
    [order, initialFile, explicit, oneFile, sinceRound, activeSlice, mode, versionChoice],
  )
  const feedback = useMemo(
    () =>
      deriveFeedbackMaps(comments, notes, selection.allParts, {
        files: allReadableOrder,
        deciding,
      }),
    [comments, notes, selection.allParts, allReadableOrder, deciding],
  )
  const sliceState = useMemo(
    () =>
      resolveActiveSlice({
        activeSlice,
        current: selection.current,
        facts,
        slices: view.slices,
        includeGenerated: folds.generated,
      }),
    [activeSlice, selection.current, facts, view.slices, folds.generated],
  )
  const filesByPath = useMemo(
    () => new Map(allReadableOrder.map((f) => [f.path, f])),
    [allReadableOrder],
  )
  return {
    groups,
    order,
    allReadableOrder,
    folded,
    facts,
    titles,
    filesByPath,
    ...selection,
    ...feedback,
    ...sliceState,
  }
}
