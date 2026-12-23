import { PenLineIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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
import { seenAtGate } from "../steps/stop/seen-page.ts"
import { ApprovePrimaryControl, ApproveStatusNotice } from "./ApproveCardMenus.tsx"
import {
  computeApproveCardState,
  type DecisionRoute,
  humanPlanItems,
  humanQuestions,
  isFinalApprovalQuestion,
  isPlanApprovalQuestion,
  resolveBuildHereOptions,
} from "./approve-card-state.ts"
import { useTurnSnapshot } from "./projection.ts"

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

type PlanDecisionInput = {
  decision: "approved" | "changes"
  remark?: string
  route: DecisionRoute
  here: boolean
  force?: boolean
}

function forcedHandoverOf(
  route: DecisionRoute,
  buildHere: TaskSurfaceProps["buildHere"],
): "fresh" | "manual" | "continue" | undefined {
  if (!buildHere) return undefined
  if (route === "fresh") return "fresh"
  if (route === "choose") return "manual"
  if (route === "here" && buildHere.route !== "terminal") return "continue"
  return undefined
}

async function dispatchPlanDecision(
  surface: TaskSurfaceProps,
  input: PlanDecisionInput,
): Promise<boolean | undefined> {
  const { decision, remark, route, here, force = false } = input
  if (force && decision === "approved") {
    const handover = forcedHandoverOf(route, surface.buildHere)
    await surface.api.gate(surface.task.id, decision, remark, surface.task.gate?.id, undefined, {
      force: true,
      ...(handover !== undefined ? { handover } : {}),
      ...seenAtGate(surface.task),
    })
    surface.reload()
    if (route === "choose" && surface.buildHere) {
      window.dispatchEvent(
        new CustomEvent("qualitylayer:build-options", { detail: surface.task.id }),
      )
    }
    return true
  }
  if (
    decision === "approved" &&
    route !== "choose" &&
    (route === "fresh" || here) &&
    surface.buildHere
  ) {
    const opts = resolveBuildHereOptions(surface.buildHere.route === "terminal", route)
    return surface.buildHere.start(remark, opts)
  }
  if (surface.onPlanDecision) return surface.onPlanDecision(decision, remark)
  if (remark === undefined) {
    await surface.live.decide(decision)
    return true
  }
  await surface.api.gate(
    surface.task.id,
    decision,
    remark,
    surface.task.gate?.id,
    undefined,
    seenAtGate(surface.task),
  )
  surface.reload()
  return true
}

async function submitPlanDecision(
  surface: TaskSurfaceProps,
  input: PlanDecisionInput,
): Promise<string | null> {
  try {
    if (input.decision === "approved" && input.route === "schedule") {
      window.dispatchEvent(
        new CustomEvent("qualitylayer:build-schedule", { detail: surface.task.id }),
      )
      return null
    }
    const saved = await dispatchPlanDecision(surface, input)
    return saved === false ? "Could not send your decision. Your draft is kept; try again." : null
  } catch (cause) {
    // Refused because the page moved: the new version is what the person decides on next.
    surface.reload()
    return cause instanceof Error ? cause.message : "Could not send your decision. Try again."
  }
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

function usePlanDecider(surface: TaskSurfaceProps, here: boolean, _terminal: boolean) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: another task clears this one's error
  useEffect(() => {
    setError(null)
  }, [surface.task.id])
  const defaultRoute: DecisionRoute =
    surface.buildHere?.route !== "terminal" && surface.buildHere?.defaultMode === "fresh"
      ? "fresh"
      : here
        ? "here"
        : "choose"
  const decide = async (
    decision: "approved" | "changes",
    remark?: string,
    route: DecisionRoute = defaultRoute,
    force = false,
  ) => {
    setSaving(true)
    setError(null)
    const err = await submitPlanDecision(surface, { decision, remark, route, here, force })
    if (err !== null) setError(err)
    setSaving(false)
  }
  return { saving, error, setError, decide, defaultRoute }
}

function useReviewConfirm(
  state: ReturnType<typeof computeApproveCardState>,
  defaultRoute: DecisionRoute,
  decide: (
    decision: "approved" | "changes",
    remark?: string,
    route?: DecisionRoute,
    force?: boolean,
  ) => Promise<void>,
) {
  const [confirmRoute, setConfirmRoute] = useState<DecisionRoute | null>(null)

  const handleDecision = (decision: "approved" | "changes", route?: DecisionRoute) => {
    if (decision === "approved" && state.reviewPending && state.changes === 0) {
      setConfirmRoute(route ?? defaultRoute)
      return
    }
    void decide(decision, undefined, route)
  }

  const handleApproveAnyway = () => {
    const route = confirmRoute ?? undefined
    setConfirmRoute(null)
    void decide("approved", undefined, route, true)
  }

  return {
    open: confirmRoute !== null,
    close: () => setConfirmRoute(null),
    handleDecision,
    handleApproveAnyway,
  }
}

function ApproveAnywayDialog({
  working,
  open,
  reviewState,
  saving,
  onClose,
  onApproveAnyway,
}: {
  open: boolean
  working: boolean
  reviewState: string | undefined
  saving: boolean
  onClose: () => void
  onApproveAnyway: () => void
}) {
  const running = reviewState === "running"
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent data-testid="approve-anyway-dialog">
        <DialogHeader>
          <DialogTitle>
            {running
              ? "Second opinion is still running"
              : working
                ? "Incorporating findings"
                : "Waiting for the planner"}
          </DialogTitle>
          <DialogDescription>
            {running
              ? "The second opinion is still running and its findings will be incorporated automatically. Wait for it to finish, or approve the Plan as it stands?"
              : "Wait for the planner to address the findings, or approve the Plan as it stands?"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={onClose}>
            Wait for agent
          </Button>
          <Button
            variant="default"
            disabled={saving}
            data-testid="approve-anyway-confirm"
            onClick={onApproveAnyway}
          >
            {saving ? "Approving…" : "Approve anyway"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
    const reviewing = state.review?.state === "running"
    const label = reviewing ? "Reviewing Plan" : state.reviewLabel
    const moving = reviewing || state.working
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
        <span className="ir-plan-approve-group">
          <ApproveStatusNotice
            taskId={surface.task.id}
            reviewPending={false}
            reviewRunning={state.review?.state === "running"}
            reviewLabel={state.reviewLabel}
            explanation={state.explanation}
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
            reviewPending={state.reviewPending}
            reviewRunning={state.review?.state === "running"}
            reviewLabel={state.reviewLabel}
            reason={state.reason}
            waiting={state.waiting}
            explanation={state.explanation}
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
        working={state.working}
        reviewState={state.review?.state}
        saving={saving}
        onClose={confirm.close}
        onApproveAnyway={confirm.handleApproveAnyway}
      />
    </>
  )
}
