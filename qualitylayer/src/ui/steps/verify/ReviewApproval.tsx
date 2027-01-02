import { CheckIcon, InfoIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { TaskSurfaceProps } from "../../interaction/props.ts"
import { useMainShortcut } from "../../kit/StepLine.tsx"
import { useWatchOnly, WatchOnlyHint } from "../../kit/WatchOnly.tsx"
import { RequestChanges } from "../stop/RequestChanges.tsx"
import { useFeedbackGuard, waitingComments } from "./FeedbackGuard.tsx"
import { RequestReview } from "./RequestReview.tsx"
import { askForChanges, saveApproval, sendComments } from "./review-decision.ts"

function approvalLabel(saving: boolean, saved: boolean, error: string | null) {
  if (saving) return "Saving…"
  if (saved) return "Approved"
  if (error) return "Try again"
  return "Approve result"
}

function approvalStatus(saving: boolean, saved: boolean, error: string | null) {
  if (saving) return "Saving approval…"
  if (saved) return "Approved"
  return error ? "Not saved. Your review is kept." : null
}

function ApprovalStatus({
  saving,
  saved,
  error,
  lock,
}: {
  saving: boolean
  saved: boolean
  error: string | null
  lock: string | null
}) {
  const words = approvalStatus(saving, saved, error) ?? lock
  return (
    <>
      <span
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className={error ? "review-approval-error" : "ir-muted"}
        data-lock={error === null && lock !== null}
        title={lock === null ? undefined : "You approve once every part has shipped or was dropped"}
      >
        {words}
      </span>
      {error ? (
        <Popover>
          <PopoverTrigger
            render={<Button variant="ghost" size="sm" aria-label="Approval error details" />}
          >
            <InfoIcon size={14} aria-hidden="true" />
            Details
          </PopoverTrigger>
          <PopoverContent align="end" collisionPadding={8} className="review-approval-diagnostics">
            <p>{error}</p>
          </PopoverContent>
        </Popover>
      ) : null}
    </>
  )
}

/** The final decision uses the same header slot as Plan, without turning evidence into questions. */
export function ReviewApproval({ surface }: { surface: TaskSurfaceProps }) {
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Approve works even if the agent is stopped and NEVER pushes or opens a pull request.
  const watchOnly = useWatchOnly()
  const working = saving || sending || surface.live.busy
  const disabled = working || saved || watchOnly
  // Only a large change has one: parts of it that have not shipped (core/board/task-parts.ts).
  const lock = saved ? null : (surface.task.gate?.locked ?? null)
  const requestChanges = (note?: string) => askForChanges(surface, note)
  const feedback = useFeedbackGuard(surface.task, surface.api, surface.reload, requestChanges)
  const waiting = waitingComments(surface.task)
  const comments = waiting.lines.length + waiting.page.length
  const sendBack = async (note: string): Promise<boolean> => {
    setSending(true)
    setError(null)
    const refused = await sendComments(surface, note)
    setError(refused)
    setSending(false)
    surface.reload()
    return refused === null
  }
  const approve = async (discarded = false) => {
    if (!discarded && !feedback.confirm()) return
    if (disabled || lock !== null) return
    setSaving(true)
    setError(null)
    const outcome = await saveApproval(surface)
    if (outcome.saved) setSaved(true)
    setError(outcome.error)
    setSaving(false)
  }
  useMainShortcut({
    disabled: disabled || lock !== null || feedback.open,
    onClick: () => void approve(),
  })
  return (
    <fieldset
      className="ir-plan-approval review-header-actions"
      aria-label="Review actions"
      data-testid="review-approval-actions"
    >
      <RequestReview
        key={surface.task.id}
        task={surface.task}
        disabled={disabled}
        reload={surface.reload}
      />
      {feedback.dialog(() => approve(true))}
      <ApprovalStatus saving={saving} saved={saved} error={error} lock={lock} />
      <WatchOnlyHint on={watchOnly}>
        <RequestChanges
          stage="the result"
          comments={comments}
          busy={sending}
          disabled={disabled}
          onSend={sendBack}
        />
      </WatchOnlyHint>
      {/* A plain Approve that never pushes (Max, 11 Nov): Create pull request comes after it. */}
      {lock === null ? (
        <WatchOnlyHint on={watchOnly}>
          <Button disabled={disabled} onClick={() => void approve()}>
            <CheckIcon size={14} aria-hidden="true" />
            {approvalLabel(saving, saved, error)}
          </Button>
        </WatchOnlyHint>
      ) : null}
    </fieldset>
  )
}
