// What stands between the person and the click, right above the button it holds: the approved files are
// not what they were, a step stopped, or the text still lacks something.

import { CheckIcon, FileTextIcon, InfoIcon, RotateCcwIcon, TriangleAlertIcon } from "lucide-react"
import { type ReactElement, type ReactNode, useState } from "react"
import { Button } from "@/components/ui/button"
import { ScrollPre } from "@/components/ui/scroll-stop"
import { laterWords } from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api } from "../../../api.ts"
import { LandingDiffDialog } from "../LandingDiffDialog.tsx"
import { Commits } from "./PublishWork.tsx"
import type { Failure } from "./use-publish.ts"

type Tone = "plain" | "wait" | "stop"

/** One note: its mark, its words, and what can be done about it beside them. */
export function Note({
  tone = "plain",
  children,
  actions,
  ...section
}: {
  tone?: Tone
  children: ReactNode
  actions?: ReactNode
  role?: "alert" | "status"
  "data-testid"?: string
}): ReactElement {
  const Mark = tone === "plain" ? InfoIcon : TriangleAlertIcon
  return (
    <div {...section} className="cpr-note" data-tone={tone}>
      <Mark size={14} aria-hidden="true" />
      <div>{children}</div>
      {actions ? <div className="cpr-note-acts">{actions}</div> : null}
    </div>
  )
}

/** The change is not the approved one any more. What settles it is the button in the foot. */
export function BlockedNote({
  blocked,
  untouched,
  taskId,
  api,
  again,
  onShown,
  error,
}: {
  blocked: NonNullable<PublishFacts["blocked"]>
  /** No earlier step of this click went through. */
  untouched: boolean
  taskId: string
  api: Api | undefined
  /** Look at the checkout again, after taking the commits off the branch. */
  again: () => void
  /** What View the change showed: only that is approved. */
  onShown: (head: string) => void
  /** Why the change could not be approved. */
  error: string | null
}): ReactElement {
  const [viewing, setViewing] = useState(false)
  const { since } = blocked
  const count = since?.commits.length ?? 0
  const them = count === 1 ? "it" : "them"
  return (
    <Note
      tone="wait"
      role="alert"
      data-testid="cpr-blocked"
      actions={
        since && api ? (
          <>
            <Button variant="outline" size="sm" onClick={() => setViewing(true)}>
              <FileTextIcon aria-hidden="true" />
              View the change
            </Button>
            <Button variant="ghost" size="sm" data-testid="cpr-check-again" onClick={again}>
              <RotateCcwIcon aria-hidden="true" />
              Check again
            </Button>
          </>
        ) : null
      }
    >
      <p>
        {blocked.why}
        {untouched ? " Nothing was committed or pushed." : ""}
      </p>
      {since && count > 0 ? (
        <>
          <Commits commits={since.commits} />
          <p className="cpr-dim">
            To leave {them} out, take {them} off this branch in Git, then check again.
          </p>
        </>
      ) : null}
      {error ? <p>{error}</p> : null}
      {since && api ? (
        <LandingDiffDialog
          taskId={taskId}
          api={api}
          open={viewing}
          onOpenChange={setViewing}
          onShown={onShown}
        />
      ) : null}
    </Note>
  )
}

/** Made after the approval and not needed for this request: it stays here until the person approves it. */
export function LaterNote({
  later,
  taskId,
  api,
  saving,
  error,
  onShown,
  approve,
}: {
  later: NonNullable<PublishFacts["later"]>
  taskId: string
  api: Api
  saving: boolean
  error: string | null
  onShown: (head: string) => void
  approve: () => void
}): ReactElement {
  const [viewing, setViewing] = useState(false)
  const count = later.commits.length
  return (
    <Note
      data-testid="cpr-later"
      actions={
        <>
          <Button variant="outline" size="sm" onClick={() => setViewing(true)}>
            <FileTextIcon aria-hidden="true" />
            View the change
          </Button>
          <Button variant="outline" size="sm" disabled={saving} onClick={approve}>
            <CheckIcon aria-hidden="true" />
            {saving ? "Saving…" : `Approve ${count === 1 ? "it" : "them"} too`}
          </Button>
        </>
      }
    >
      <p>{laterWords(count)}</p>
      <Commits commits={later.commits} />
      {error ? <p role="alert">{error}</p> : null}
      <LandingDiffDialog
        taskId={taskId}
        api={api}
        open={viewing}
        onOpenChange={setViewing}
        onShown={onShown}
      />
    </Note>
  )
}

/** The step that stopped: why, what everything is like now, and what was printed. */
export function FailureNote({ failure }: { failure: Failure }): ReactElement {
  return (
    <Note tone="stop" role="alert" data-testid="cpr-failed">
      <p>
        <b>{failure.why}.</b> {failure.state}
      </p>
      {failure.output ? <ScrollPre name="What was printed">{failure.output}</ScrollPre> : null}
    </Note>
  )
}
