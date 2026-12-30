// The notes between the sheet and its foot, in the order they matter; most of the time there are none.

import type { ReactElement } from "react"
import { Button } from "@/components/ui/button"
import { unsureWords } from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api } from "../../../api.ts"
import { BlockedNote, FailureNote, LaterNote, Note } from "./Notes.tsx"
import type { sheetDraft } from "./sheet-draft.ts"
import type { Failure } from "./use-publish.ts"
import type { useSinceApproval } from "./use-since-approval.ts"

type Draft = ReturnType<typeof sheetDraft>
type Approval = {
  facts: PublishFacts
  taskId: string
  api: Api | undefined
  since: ReturnType<typeof useSinceApproval>
  again: () => void
  /** No earlier step of this click went through. */
  untouched: boolean
}

/** What was changed or committed after the approval. */
function SinceNote({ facts, taskId, api, since, again, untouched }: Approval) {
  const { blocked, later } = facts
  const { error, shown, saving } = since
  const look = { taskId, error, onShown: shown }
  if (blocked)
    return <BlockedNote {...look} blocked={blocked} untouched={untouched} api={api} again={again} />
  if (!later || !api) return null
  const approve = () => void since.approve(later)
  return <LaterNote {...look} later={later} api={api} saving={saving} approve={approve} />
}

/** What the text or the fields still lack. */
function DraftNotes({ draft, onBody }: { draft: Draft; onBody: (text: string) => void }) {
  return (
    <>
      {draft.privateText ? (
        <Note
          tone="wait"
          role="alert"
          actions={
            <Button variant="outline" size="sm" onClick={() => onBody(draft.shown)}>
              Remove it
            </Button>
          }
        >
          <p>The text holds QualityLayer's private Ship section.</p>
        </Note>
      ) : null}
      {draft.lacks ? (
        <Note tone="wait" role="status">
          <p>{draft.lacks}</p>
        </Note>
      ) : null}
    </>
  )
}

export function SheetNotes({
  draft,
  failure,
  said,
  onBody,
  ...approval
}: Approval & {
  draft: Draft
  failure: Failure | null
  /** What a step that went through still had to say. */
  said: string | undefined
  onBody: (text: string) => void
}): ReactElement {
  const { why, blocked, secrets, unsure } = approval.facts
  return (
    <div className="cpr-notes">
      {why ? <Note data-testid="cpr-why">{why}</Note> : null}
      {secrets ? (
        <Note tone="wait" role="status" data-testid="cpr-secrets">
          <p>{secrets}.</p>
        </Note>
      ) : null}
      {unsure ? (
        <Note tone="wait" role="status" data-testid="cpr-unsure">
          <p title={unsure.join("\n")}>{unsureWords(unsure)}</p>
        </Note>
      ) : null}
      <SinceNote {...approval} />
      {failure ? <FailureNote failure={failure} /> : null}
      {said ? (
        <Note tone="wait" role="status">
          <p>{said}</p>
        </Note>
      ) : null}
      {blocked ? null : <DraftNotes draft={draft} onBody={onBody} />}
    </div>
  )
}
