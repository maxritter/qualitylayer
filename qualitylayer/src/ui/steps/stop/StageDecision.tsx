// The person's decision at a gate a factory's own stage holds (Bugfix's Reproduce, a staged pull
// request), in the header where every stop is decided: Approve or Request changes, for a publication
// Create pull request or Leave it. The Plan's and the final approval have their own controls there.

import { CheckIcon, GitPullRequestIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { Button } from "@/components/ui/button"
import type { StageGateHold } from "../../../core/factory-runtime/stage-hold.ts"
import type { ResolvedFactoryRun } from "../../../factory-contracts.ts"
import type { Api, TaskDetail } from "../../api.ts"
import { useMainShortcut } from "../../kit/StepLine.tsx"
import { useWatchOnly, WatchOnlyHint } from "../../kit/WatchOnly.tsx"
import { CreatePrSheet, canCreatePullRequest } from "../verify/CreatePrSheet.tsx"
import { pageComments } from "./page-comments.ts"
import { RequestChanges } from "./RequestChanges.tsx"
import { seenPage } from "./seen-page.ts"

type Decide = Parameters<NonNullable<Api["factoryGate"]>>[1]["decision"]

function useDecision(reload: () => void) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (send: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      await send()
      return true
    } catch (cause) {
      const said = cause instanceof Error ? cause.message.trim() : ""
      setError(said || "Could not save your decision.")
      return false
    } finally {
      setBusy(false)
      // A decision refused because the page moved: read it again, so the person sees the new one.
      reload()
    }
  }
  return { busy, error, save }
}

export function StageDecision({
  task,
  run,
  hold,
  api,
  reload,
}: {
  task: TaskDetail
  run: ResolvedFactoryRun
  hold: StageGateHold
  api: Pick<Api, "factoryGate" | "factoryPublish"> & Partial<Api>
  reload: () => void
}): ReactElement {
  const { stage, attempt, gate, def } = hold
  const { busy, error, save } = useDecision(reload)
  const [prOpen, setPrOpen] = useState(false)
  const watchOnly = useWatchOnly()
  const page = task.stops?.[stage.id]?.page ?? null
  const comments = page === null ? 0 : pageComments(task, page.file).length
  const publish = gate.kind === "publish"
  const canPr = publish && def?.action === "pr.create" && canCreatePullRequest(task)
  const off = busy || watchOnly || (publish ? !api.factoryPublish : !api.factoryGate)

  const leave = () =>
    save(async () =>
      api.factoryPublish?.(task.id, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        attemptId: attempt.attemptId,
        gateId: gate.gateId,
        // Nothing is published: a round without a recorded tree still names what was declined.
        approvedHeadDigest: attempt.candidate?.combinedDigest ?? gate.revisionDigest,
        outcome: "declined",
      }),
    )
  const decide = (decision: Decide, note = "") =>
    save(async () =>
      api.factoryGate?.(task.id, {
        expectedRevision: run.revision,
        inputId: crypto.randomUUID(),
        gateKey: {
          runId: run.runId,
          attemptId: attempt.attemptId,
          gateId: gate.gateId,
          revisionDigest: gate.revisionDigest,
          candidateDigest: attempt.candidate?.combinedDigest ?? null,
        },
        decision,
        // The page as the person has it: another one there by now is refused, never approved unseen.
        ...seenPage(task.id, stage.id),
        ...(decision === "changes-requested" && note !== "" ? { remark: note } : {}),
      }),
    )
  useMainShortcut(
    publish
      ? undefined
      : { label: "Approve", disabled: off, onClick: () => void decide("approved") },
  )
  const asks = def?.prompt ?? `Review ${stage.displayName}`

  return (
    <fieldset
      className="ir-plan-approval review-header-actions"
      aria-label={`Your decision on ${stage.displayName}`}
      data-testid="factory-stage-gate"
      data-stage-decision
      tabIndex={-1}
      data-gate={gate.gateId}
    >
      {error ? (
        <span className="review-approval-error" role="alert">
          {error}
        </span>
      ) : null}
      {publish ? (
        <>
          <WatchOnlyHint on={watchOnly}>
            <Button
              type="button"
              variant="outline"
              data-testid="stage-gate-leave"
              disabled={off}
              onClick={() => void leave()}
            >
              Leave it
            </Button>
          </WatchOnlyHint>
          {canPr ? (
            <WatchOnlyHint on={watchOnly}>
              <Button
                type="button"
                data-testid="stage-gate-pr"
                title={asks}
                disabled={busy || watchOnly}
                onClick={() => setPrOpen(true)}
              >
                <GitPullRequestIcon size={14} aria-hidden="true" />
                Create pull request
              </Button>
            </WatchOnlyHint>
          ) : null}
        </>
      ) : (
        <>
          <WatchOnlyHint on={watchOnly}>
            <RequestChanges
              stage={stage.displayName}
              comments={comments}
              busy={busy}
              disabled={off}
              onSend={(note) => decide("changes-requested", note)}
            />
          </WatchOnlyHint>
          <WatchOnlyHint on={watchOnly}>
            <Button
              type="button"
              data-testid="stage-gate-approve"
              title={asks}
              disabled={off}
              onClick={() => void decide("approved")}
            >
              <CheckIcon size={14} aria-hidden="true" />
              {busy ? "Saving…" : "Approve"}
            </Button>
          </WatchOnlyHint>
        </>
      )}
      {canPr ? (
        <CreatePrSheet
          open={prOpen}
          onOpenChange={setPrOpen}
          task={task}
          api={api as Api}
          reload={reload}
        />
      ) : null}
    </fieldset>
  )
}
