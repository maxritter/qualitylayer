import { PenLineIcon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { Item } from "../../core/items.ts"
import { WATCH_ONLY } from "../../core/watch-only.ts"
import { useNow } from "../hooks.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { jumpToItem } from "../jump.ts"
import { useMainShortcut } from "../kit/StepLine.tsx"
import { useWatchOnly } from "../kit/WatchOnly.tsx"
import { WhoMark } from "../kit/WhoMark.tsx"
import { jumpId } from "../step-page/jump.ts"
import { RequestChanges } from "../steps/stop/RequestChanges.tsx"
import { ApproveAnywayDialog } from "./ApproveAnywayDialog.tsx"
import { ApprovePrimaryControl, ApproveStatusNotice } from "./ApproveCardMenus.tsx"
import {
  computeApproveCardState,
  humanPlanItems,
  humanQuestions,
  isFinalApprovalQuestion,
  isPlanApprovalQuestion,
  SAVING_DECISION,
} from "./approve-card-state.ts"
import { useTurnSnapshot } from "./projection.ts"
import { usePlanDecider, useReviewConfirm } from "./use-plan-decider.ts"

export { humanPlanItems, humanQuestions, isFinalApprovalQuestion, isPlanApprovalQuestion }

/** Scroll the Your call into view and give it focus. */
function jumpToCall(id: string): void {
  const el = document.getElementById(jumpId(id))
  if (el === null) {
    jumpToItem(id)
    return
  }
  for (let parent = el?.parentElement; parent; parent = parent.parentElement) {
    if (parent instanceof HTMLDetailsElement) parent.open = true
  }
  el?.scrollIntoView?.({ block: "center", behavior: "smooth" })
  el?.focus?.({ preventScroll: true })
}

function CallsLeftChip({
  taskId,
  calls,
  reason,
}: {
  taskId: string
  calls: Item[]
  reason: string | null
}) {
  return (
    <>
      <button
        type="button"
        className="ir-call-chip"
        data-testid="calls-left"
        title="Go to the first call"
        onClick={() => jumpToCall(calls[0]?.id ?? "")}
      >
        <WhoMark who="you" />
        {calls.length === 1 ? "1 call left" : `${calls.length} calls left`}
      </button>
      {reason ? (
        <span id={`plan-approval-reason-${taskId}`} hidden>
          {reason}
        </span>
      ) : null}
    </>
  )
}

/** What the agent hears when the person sends back a Plan nobody wrote. */
const ASK_FOR_PLAN = "The Plan is not written yet. Write it, then open its approval again."

/** The main move on an approval without a Plan: the agent gets it back and writes it. */
function AskForPlan({ disabled, onAsk }: { disabled: boolean; onAsk: () => void }) {
  return (
    <Button
      variant="default"
      disabled={disabled}
      data-testid="ask-for-plan"
      title="Your agent writes the Plan, then asks for your approval again"
      onClick={onAsk}
    >
      <PenLineIcon size={14} aria-hidden="true" />
      Ask for the Plan
    </Button>
  )
}

/** A Plan that approves itself: what it waits for, in place of Approve. */
function AutonomousPlanStatus({
  reviewing,
  working,
  reviewLabel,
}: {
  reviewing: boolean
  working: boolean
  reviewLabel: string
}) {
  const label = reviewing ? "Reviewing Plan" : reviewLabel
  const moving = reviewing || working
  const tip = moving
    ? "The Plan approves itself into Implement once the planner has folded in the review's findings."
    : "The Plan approves itself when the planner opens its gate again. To approve it yourself, run qualitylayer task set gates=two-gates."
  return (
    <fieldset
      className="ir-plan-approval"
      data-testid="plan-autonomous-status"
      aria-label="Autonomous plan status"
    >
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger className="ir-plan-autonomous-status" type="button">
            <WhoMark who="agent" running={moving} />
            <span role="status">{label}</span>
          </TooltipTrigger>
          <TooltipContent>{tip}</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    </fieldset>
  )
}

/** The single Plan action bar. Feedback remains a draft until the guarded decision is saved. */
export function ApproveCard({
  items,
  busy,
  surface,
}: {
  items: Item[]
  busy: boolean
  surface: TaskSurfaceProps
}) {
  const turn = useTurnSnapshot(surface.task.id)
  // A clock between polls, so a planner that went quiet stops reading as incorporating.
  const now = useNow(Boolean(surface.task.live?.signals), 5000)
  const watchOnly = useWatchOnly()
  const found = computeApproveCardState(items, turn, busy, surface, now)
  // A browser that may only watch reads that first, whatever else holds the Plan.
  const state = watchOnly
    ? { ...found, disabled: true, waiting: undefined, explanation: WATCH_ONLY }
    : found
  const { saving, error, decide, defaultRoute } = usePlanDecider(
    surface,
    state.here,
    state.terminal,
  )
  const explanation = saving ? SAVING_DECISION : state.explanation
  const confirm = useReviewConfirm(state, defaultRoute, decide)
  // Only while the Plan's review runs does the Plan wait for its auto-approval; any other pending
  // Plan gate keeps Approve, since approving is always the person's to do.
  const autonomousWaiting =
    state.skipsPlan && state.reviewPending && state.changes === 0 && !state.callsLeft

  const askForPlan = () => void decide("changes", ASK_FOR_PLAN)
  useMainShortcut({
    label: state.unwritten ? "Ask for the Plan" : state.approveLabel,
    disabled: autonomousWaiting || state.disabled || saving,
    onClick: state.unwritten
      ? askForPlan
      : () => confirm.handleDecision(state.changes ? "changes" : "approved"),
  })

  if (autonomousWaiting) {
    return (
      <AutonomousPlanStatus
        reviewing={state.reviewRunning}
        working={state.working}
        reviewLabel={state.waitLabel}
      />
    )
  }

  return (
    <>
      <fieldset
        className="ir-plan-approval"
        data-testid="plan-review-actions"
        aria-label="Plan review actions"
      >
        {error ? <span role="alert">{error}</span> : null}
        {state.callsLeft ? (
          <CallsLeftChip taskId={surface.task.id} calls={state.calls} reason={state.reason} />
        ) : null}
        {state.unwritten ? (
          <AskForPlan disabled={busy || saving || watchOnly} onAsk={askForPlan} />
        ) : null}
        {state.unwritten || state.changes > 0 ? null : (
          <RequestChanges
            stage="the Plan"
            comments={0}
            busy={saving}
            disabled={busy || saving || watchOnly}
            onSend={(note) => decide("changes", note)}
          />
        )}
        <span className="ir-plan-approve-group">
          <ApproveStatusNotice
            taskId={surface.task.id}
            reviewPending={false}
            reviewRunning={state.reviewRunning}
            reviewLabel={state.waitLabel}
            explanation={explanation}
            waiting={state.waiting}
            callsLeft={state.callsLeft}
            reason={state.reviewPending ? null : state.reason}
            locked={state.reviewPending ? null : state.locked}
          />
          <ApprovePrimaryControl
            taskId={surface.task.id}
            disabled={state.disabled}
            saving={saving}
            notReady={state.notReady}
            second={state.unwritten}
            changes={state.changes}
            waitsForAgents={state.waitsForAgents}
            agentsBusy={state.agentsBusy}
            waitLabel={state.waitLabel}
            reason={state.reason}
            waiting={state.waiting}
            explanation={explanation}
            buildHere={state.buildHere}
            terminal={state.terminal}
            here={state.here}
            approveLabel={state.approveLabel}
            onDecide={confirm.handleDecision}
          />
        </span>
      </fieldset>
      <ApproveAnywayDialog
        open={confirm.open}
        editing={state.editing}
        asleep={state.asleep}
        working={state.working}
        reviewState={state.review?.state}
        saving={saving}
        onClose={confirm.close}
        onApproveAnyway={confirm.handleApproveAnyway}
      />
    </>
  )
}
