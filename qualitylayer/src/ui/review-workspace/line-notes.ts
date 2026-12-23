// What stands under a line of the code: a reviewer's or a check's finding, a comment the person made,
// or a comment a pull request review drafted. One shape, so the viewer places them all the same way.

import type { Comment } from "../../core/gate/comments.ts"
import type { LineFinding } from "../../core/review/findings.ts"
import type { TaskDetail } from "../api.ts"
import { type Draft, parseDrafts } from "../steps/factory/review-drafts.ts"
import type { Anchor } from "../timeline/FilesChanged.tsx"
import { buildLineComments, lineComments } from "./line-drafts.ts"
import { type FilePart, fileParts } from "./parts.ts"
import { changedFileOf } from "./target.ts"

export type LineNote = { key: string; file: string; side: Anchor["side"]; line: number } & (
  | { kind: "finding"; finding: LineFinding }
  | { kind: "comment"; comment: Comment; waits: boolean }
  | { kind: "draft"; draft: Draft }
)

/** The comments a pull request review drafted: what the last stage that wrote any holds. */
export function draftedNotes(
  task: Pick<TaskDetail, "factoryRun">,
  paths: readonly string[],
): LineNote[] {
  const run = task.factoryRun
  if (run?.pinnedSpec.kind !== "review") return []
  const written = run.attempts
    .map((attempt) => parseDrafts(attempt.output ?? ""))
    .findLast((drafts) => drafts !== null)
  return (written ?? []).flatMap((draft, index): LineNote[] => {
    const file = draft.place ? changedFileOf(paths, draft.place.file) : null
    if (!draft.place || file === null) return []
    return [
      { key: `draft:${index}`, kind: "draft", file, side: "new", line: draft.place.end, draft },
    ]
  })
}

export function commentNotes(task: Pick<TaskDetail, "comments">): LineNote[] {
  const waiting = lineComments(task).flatMap((comment): LineNote[] =>
    comment.anchor
      ? [
          {
            key: `comment:${comment.id}`,
            kind: "comment",
            file: comment.anchor.file,
            side: comment.anchor.side,
            line: comment.anchor.line,
            comment,
            waits:
              comment.delivered !== true &&
              comment.answer === undefined &&
              comment.resolved === undefined,
          },
        ]
      : [],
  )
  const sent = buildLineComments(task).flatMap((comment): LineNote[] => {
    const place = comment.build
    if (place?.line === undefined) return []
    return [
      {
        key: `comment:${comment.id}`,
        kind: "comment",
        file: place.id,
        side: place.side ?? "new",
        line: place.end ?? place.line,
        comment,
        waits: false,
      },
    ]
  })
  return [...waiting, ...sent]
}

export const findingNotes = (findings: readonly LineFinding[]): LineNote[] =>
  findings.map((finding) => ({
    key: `finding:${finding.id}`,
    kind: "finding",
    file: finding.file,
    side: "new",
    line: finding.line,
    finding,
  }))

export function notesByFile(notes: readonly LineNote[]): ReadonlyMap<string, LineNote[]> {
  const byFile = new Map<string, LineNote[]>()
  for (const note of notes) byFile.set(note.file, [...(byFile.get(note.file) ?? []), note])
  return byFile
}

/**
 * The part of a file a note stands on: the version its comment was made on, else the newest, whose new
 * side is the text a line number means.
 */
export function standsOn(note: LineNote, item: FilePart): boolean {
  const parts = fileParts(item.file)
  if (parts.length === 1) return true
  const stamp = note.kind === "comment" ? note.comment.anchor?.stamp : undefined
  if (stamp !== undefined && parts.some((part) => part.stamp === stamp)) return item.stamp === stamp
  return item.index === parts.length - 1
}
