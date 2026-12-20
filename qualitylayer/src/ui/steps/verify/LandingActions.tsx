// The header's decision slot for a shipped task, where Approve stood on Review: Approve change when
// commits were made after the approval (it approves that head and nothing else, and never reopens the
// workflow), and Start a follow-up once the change has landed.

import { CheckIcon, GitPullRequestIcon, PlusIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "@/components/ui/button"
import type { TaskDetail } from "../../api.ts"
import { startFollowUp } from "../../follow-up.ts"
import type { TaskSurfaceProps } from "../../interaction/props.ts"
import { finalApproved, landingOf, landingWaits, pendingHead, prOpen } from "../../shell/lines.ts"
import { CreatePrSheet, type CreatePrSubmission } from "./CreatePrSheet.tsx"

/** Whether the header has something to offer for this task after its approval. */
export const landingActionsShow = (task: TaskDetail): boolean =>
  !task.archived &&
  ((finalApproved(task) && !prOpen(task) && task.landing?.state !== "landed") ||
    (task.stage === "shipped" &&
      (landingWaits(task) || (task.landing?.state === "landed" && task.landing.how !== "legacy"))))

export function LandingActions({ surface }: { surface: TaskSurfaceProps }) {
  const { task } = surface
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [prSheetOpen, setPrSheetOpen] = useState(false)
  if (!landingActionsShow(task)) return null
  const canCreatePr = finalApproved(task) && !prOpen(task) && task.landing?.state !== "landed"
  const submitCreatePr = async (submission: CreatePrSubmission) => {
    const run = task.factoryRun
    const publishAttempt = run
      ? [...run.attempts].reverse().find((a) => a.gates.some((g) => g.kind === "publish"))
      : undefined
    const publishGate = publishAttempt?.gates.find((g) => g.kind === "publish")
    if (run && publishAttempt && publishGate && surface.api.factoryPublish) {
      const headDigest =
        publishAttempt.candidate?.combinedDigest ??
        run.attempts.at(-1)?.candidate?.combinedDigest ??
        task.checkedChange?.head ??
        ""
      await surface.api.factoryPublish(task.id, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        attemptId: publishAttempt.attemptId,
        gateId: publishGate.gateId,
        approvedHeadDigest: headDigest,
        outcome: "done",
        title: submission.title,
        body: submission.body,
        forge: submission.forge,
        sourceBranch: submission.sourceBranch,
        targetBranch: submission.targetBranch,
        reviewers: submission.reviewers,
        assetBranch: submission.assetBranch,
      })
      surface.reload()
      return
    }
    await surface.api.gate(
      task.id,
      "approved",
      `${submission.title}\n\n${submission.body}`,
      task.gate?.id,
      "pull-request",
      { revision: task.gate?.revision },
    )
    surface.reload()
  }
  const head = pendingHead(landingOf(task))
  if (!landingWaits(task) || head === null)
    return (
      <>
        <fieldset
          className="ir-plan-approval review-header-actions"
          aria-label="Task actions"
          data-testid="landing-actions"
        >
          {canCreatePr ? (
            <Button
              variant="default"
              data-testid="open-create-pr-sheet"
              onClick={() => setPrSheetOpen(true)}
            >
              <GitPullRequestIcon size={14} aria-hidden="true" />
              Create pull request…
            </Button>
          ) : null}
          {task.landing?.state === "landed" && task.landing.how !== "legacy" ? (
            <Button
              variant="outline"
              data-testid="start-follow-up"
              onClick={() => startFollowUp(task)}
            >
              <PlusIcon size={14} aria-hidden="true" />
              Start a follow-up
            </Button>
          ) : null}
        </fieldset>
        {canCreatePr ? (
          <CreatePrSheet
            open={prSheetOpen}
            onOpenChange={setPrSheetOpen}
            task={task}
            onSubmit={submitCreatePr}
          />
        ) : null}
      </>
    )
  const approve = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    try {
      if (!task.landing?.scope) throw new Error("Refresh Review before approving this change.")
      await surface.api.approveChange(task.id, head, task.landing.scope)
      surface.reload()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The change could not be approved.")
    } finally {
      setSaving(false)
    }
  }
  return (
    <fieldset
      className="ir-plan-approval review-header-actions"
      aria-label="Review actions"
      data-testid="landing-actions"
    >
      <span
        role="status"
        aria-live="polite"
        className={error ? "review-approval-error" : "ir-muted"}
      >
        {saving ? "Saving approval…" : error}
      </span>
      <Button disabled={saving} data-testid="approve-change" onClick={() => void approve()}>
        <CheckIcon size={14} aria-hidden="true" />
        {saving ? "Saving…" : "Approve change"}
      </Button>
    </fieldset>
  )
}
