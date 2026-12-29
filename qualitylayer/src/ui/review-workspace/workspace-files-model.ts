// Pure derivation helpers for useWorkspaceFiles.

import type { WalkFile } from "../../core/review/walkthrough.ts"
import type { Comment } from "../api.ts"
import { draftsOf } from "./line-drafts.ts"
import { type LineNote, notesByFile } from "./line-notes.ts"
import { belongsToPart, type FilePart, fileParts } from "./parts.ts"
import type { ReadingMode } from "./reading.ts"
import { changedFileOf } from "./target.ts"
import type { ChoiceState } from "./useWorkspaceViewer.ts"
import { needsYou } from "./workspace-model.ts"

export function resolveSelection(params: {
  order: readonly WalkFile[]
  initialFile: string | null
  explicit: ChoiceState | null
  /** What an untouched view shows: the one file, or all of them. */
  oneFile: boolean
  mode: ReadingMode
  versionChoice: { path: string; stamp: string } | null
}) {
  const { order, initialFile, explicit, mode, versionChoice } = params
  const target = changedFileOf(
    order.map((f) => f.path),
    initialFile,
  )
  const selected = explicit?.path ?? (initialFile === null ? (order[0]?.path ?? null) : target)
  const current =
    selected !== null && order.some((file) => file.path === selected) ? selected : null
  const missing = current === null ? (explicit?.path ?? initialFile) : null
  const only = mode === "file" || (explicit?.only ?? params.oneFile)
  const activeOrder =
    missing !== null ? [] : only ? order.filter((file) => file.path === current) : [...order]
  const selectedFile = order.find((file) => file.path === current)
  const allParts = order.flatMap(fileParts)
  const partsById = new Map(allParts.map((item) => [item.id, item]))
  const selectedParts = allParts.filter((item) => item.file.path === current)
  const selectedPart =
    selectedParts.find(
      (item) => item.file.path === versionChoice?.path && item.stamp === versionChoice.stamp,
    ) ?? selectedParts.at(-1)
  return {
    current,
    missing,
    only,
    activeOrder,
    selectedFile,
    allParts,
    partsById,
    selectedParts,
    selectedPart,
  }
}

export function deriveFeedbackMaps(
  comments: readonly Comment[],
  lineNotes: readonly LineNote[],
  allParts: readonly FilePart[],
  order: { files: readonly WalkFile[]; deciding: boolean },
) {
  const notes = notesByFile(lineNotes)
  const said = lineNotes.filter((note) => note.kind !== "finding")
  const commentCounts = new Map(
    [...notesByFile(said)].map(([path, list]) => [path, list.length] as const),
  )
  const unassigned = comments.filter((comment) => {
    const anchor = comment.anchor
    return anchor !== undefined && !allParts.some((item) => belongsToPart(anchor, item))
  })
  const mine = draftsOf({ comments: [...comments] }).filter((c) => c.ask !== "question").length
  // Only a decision asks for the person: while agents work, a finding is theirs.
  const lookFirst = (order.deciding ? order.files : []).flatMap((f): [string, number][] => {
    const count = (notes.get(f.path) ?? []).filter(
      (note) => note.kind === "finding" && needsYou(note.finding),
    ).length
    return count > 0 ? [[f.path, count]] : []
  })
  return { commentCounts, notes, unassigned, mine, lookFirst }
}
