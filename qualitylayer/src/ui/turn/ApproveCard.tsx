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
import { agentIdOf } from "../../core/interaction-shell/status.ts"
import type { Item } from "../../core/items.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { jumpToItem } from "../jump.ts"
import { useMainShortcut } from "../kit/StepLine.tsx"
import { WhoMark } from "../kit/WhoMark.tsx"
import { jumpId } from "../step-page/state.ts"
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
import { OutsideBar } from "./OutsideBar.tsx"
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

function outsideContextWords(
  surface: TaskSurfaceProps,
  _terminal: boolean,
  _here: boolean,
): string {
  const name = agentName(surface.task.outside?.agent ?? agentIdOf(surface.task))
  return `${name} runs outside the App · approve here or in chat (first answer wins).`
}

type PlanDecisionInput = {
  decision: "approved" | "changes"
  remark?: string
  route: DecisionRoute
  here: boolean
  force?: boolean
}

async function dispatchPlanDecision(
  surface: TaskSurfaceProps,
  input: PlanDecisionInput,
): Promise<boolean | undefined> {
  const { decision, remark, route, here, force = false } = input
  if (force && decision === "approved") {
    await surface.api.gate(surface.task.id, decision, remark, surface.task.gate?.id, undefined, {
      force: true,
    })
    surface.reload()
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
  await surface.api.gate(surface.task.id, decision, remark, surface.task.gate?.id)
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
  return { saving, error, setError, decide }
}

function useReviewConfirm(
  surface: TaskSurfaceProps,
  state: ReturnType<typeof computeApproveCardState>,
  setError: (msg: string | null) => void,
  decide: (
    decision: "approved" | "changes",
    remark?: string,
    route?: DecisionRoute,
    force?: boolean,
  ) => Promise<void>,
) {
  const [confirmRoute, setConfirmRoute] = useState<DecisionRoute | null>(null)
  const [waking, setWaking] = useState(false)

  const handleDecision = (decision: "approved" | "changes", route?: DecisionRoute) => {
    if (decision === "approved" && state.reviewPending && state.changes === 0) {
      setConfirmRoute(route ?? (state.here ? "here" : "choose"))
      return
    }
    void decide(decision, undefined, route)
  }

  const handleWake = async () => {
    setWaking(true)
    setError(null)
    try {
      await surface.api.wakeReview(surface.task.id)
      surface.reload()
      setConfirmRoute(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not wake the agent.")
    } finally {
      setWaking(false)
    }
  }

  const handleApproveAnyway = () => {
    const route = confirmRoute ?? undefined
    setConfirmRoute(null)
    void decide("approved", undefined, route, true)
  }

  return {
    open: confirmRoute !== null,
    waking,
    close: () => setConfirmRoute(null),
    handleDecision,
    handleWake,
    handleApproveAnyway,
  }
}

function ApproveAnywayDialog({
  open,
  reviewState,
  saving,
  waking,
  onClose,
  onWake,
  onApproveAnyway,
}: {
  open: boolean
  reviewState: string | undefined
  saving: boolean
  waking: boolean
  onClose: () => void
  onWake: () => void
  onApproveAnyway: () => void
}) {
  const running = reviewState === "running"
  return (
    <Dialog open={open} onOpenChange={(next) => (!next ? onClose() : undefined)}>
      <DialogContent data-testid="approve-anyway-dialog">
        <DialogHeader>
          <DialogTitle>
            {running ? "Review is still running" : "Review has unanswered findings"}
          </DialogTitle>
          <DialogDescription>
            {running
              ? "Approve anyway and continue without waiting for the review?"
              : "Approve anyway and continue, or send the findings to your agent to fold into the Plan?"}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" disabled={saving || waking} onClick={onClose}>
            Cancel
          </Button>
          {!running ? (
            <Button
              variant="outline"
              disabled={saving || waking}
              data-testid="send-findings-to-agent"
              onClick={onWake}
            >
              {waking ? "Sending…" : "Send findings to agent"}
            </Button>
          ) : null}
          <Button
            variant="default"
            disabled={saving || waking}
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
  const state = computeApproveCardState(items, turn, busy, surface)
  const { saving, error, setError, decide } = usePlanDecider(surface, state.here, state.terminal)
  const confirm = useReviewConfirm(surface, state, setError, decide)

  useMainShortcut({
    label: state.approveLabel,
    disabled: state.disabled || saving,
    onClick: () => confirm.handleDecision(state.changes ? "changes" : "approved"),
  })

  return (
    <>
      {state.outside ? (
        <OutsideBar
          testId="plan-outside-context"
          label="Agent location"
          words={outsideContextWords(surface, state.terminal, state.here)}
        />
      ) : null}
      <fieldset
        className={`ir-plan-approval${state.outside ? " ir-plan-approval-owner-outside" : ""}`}
        data-testid="plan-review-actions"
        aria-label="Plan review actions"
      >
        {error ? <span role="alert">{error}</span> : null}
        {state.callsLeft ? (
          <CallsLeftChip taskId={surface.task.id} calls={state.calls} reason={state.reason} />
        ) : null}
        <span className="ir-plan-approve-group">
          <ApproveStatusNotice
            taskId={surface.task.id}
            reviewPending={state.reviewPending}
            reviewRunning={state.review?.state === "running"}
            reviewLabel={state.reviewLabel}
            explanation={state.explanation}
            waiting={state.waiting}
            callsLeft={state.callsLeft}
            reason={state.reason}
            locked={state.locked}
          />
          <ApprovePrimaryControl
            taskId={surface.task.id}
            disabled={state.disabled}
            saving={saving}
            notReady={state.notReady}
            changes={state.changes}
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
        reviewState={state.review?.state}
        saving={saving}
        waking={confirm.waking}
        onClose={confirm.close}
        onWake={() => void confirm.handleWake()}
        onApproveAnyway={confirm.handleApproveAnyway}
      />
    </>
  )
}
