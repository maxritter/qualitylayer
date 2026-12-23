// What saving a line comment of the final review sends: every draft that stays, with the new, edited or
// removed one. The App's workspace saves them this way, and so does taking up a finding by command.

import type { ReviewAsk } from "../gate/comment-types.ts"
import type { Comment, DiffAnchor } from "../gate/comments.ts"

type LineDraft = {
  id?: string
  quote: string
  remark: string
  anchor?: DiffAnchor
  ask?: ReviewAsk
  replace?: string
}

type Holder = { comments: Comment[] }

const settled = (c: Comment) => c.answer !== undefined || c.resolved !== undefined

/** A draft of the person's own: not sent to the agent yet, and not settled without it. */
export const draftsOf = (task: Holder) =>
  task.comments
    .filter((c) => c.doc === "final" && c.source === undefined)
    .filter((c) => c.delivered !== true && !settled(c))

const toDraft = (c: Comment): LineDraft => ({
  id: c.id,
  quote: c.quote,
  remark: c.remark,
  ...(c.anchor !== undefined ? { anchor: c.anchor } : {}),
  ...(c.ask !== undefined ? { ask: c.ask } : {}),
  ...(c.replace !== undefined ? { replace: c.replace } : {}),
})

/** What a line comment saves: every draft that stays, and the new one with its anchor and kind. */
export const lineDraftsAfter = (
  task: Holder,
  change:
    | {
        add: {
          anchor: DiffAnchor
          remark: string
          text: string
          ask?: ReviewAsk
          replace?: string
        }
      }
    | { edit: { id: string; remark: string } }
    | { remove: string },
): LineDraft[] => {
  const drafts = draftsOf(task)
  if ("add" in change)
    return [
      ...drafts.map(toDraft),
      {
        quote:
          `${change.add.anchor.file}:${change.add.anchor.line}  ${change.add.text.trim()}`.slice(
            0,
            300,
          ),
        remark: change.add.remark,
        anchor: change.add.anchor,
        ...(change.add.ask !== undefined ? { ask: change.add.ask } : {}),
        ...(change.add.replace !== undefined ? { replace: change.add.replace } : {}),
      },
    ]
  if ("edit" in change) {
    const { id, remark } = change.edit
    return drafts.map((c) => (c.id === id ? { ...toDraft(c), remark } : toDraft(c)))
  }
  return drafts.filter((c) => c.id !== change.remove).map(toDraft)
}

type StampedFile = { stamp?: string; parts?: { stamp: string }[] }

/** The file version a comment on a finding's line names; none when several parts make up the file. */
export function findingFileStamp(entry: StampedFile | undefined): string | undefined {
  if (!entry) return undefined
  if (entry.parts?.length === 1) return entry.parts[0]?.stamp
  return entry.parts?.length ? undefined : entry.stamp
}

/** The person's change request a taken-up finding becomes. */
export const findingRequest = (
  finding: { by: string; file: string; line: number; what: string },
  stamp: string | undefined,
) => ({
  anchor: {
    file: finding.file,
    side: "new" as const,
    line: finding.line,
    ...(stamp ? { stamp } : {}),
  },
  remark: `${finding.by}: ${finding.what}`,
  text: "",
  ask: "change" as const,
})
