// The Plan approval's own state: a decision being sent and why it failed, and the question before
// approving while a second opinion is out or the planner takes in an edit.

import { useEffect, useState } from "react"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import type { computeApproveCardState, DecisionRoute } from "./approve-card-state.ts"
import { submitPlanDecision } from "./plan-decision.ts"

export function usePlanDecider(surface: TaskSurfaceProps, here: boolean, _terminal: boolean) {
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
  ): Promise<boolean> => {
    setSaving(true)
    setError(null)
    const err = await submitPlanDecision(surface, { decision, remark, route, here, force })
    if (err !== null) setError(err)
    setSaving(false)
    return err === null
  }
  return { saving, error, setError, decide, defaultRoute }
}

export function useReviewConfirm(
  state: ReturnType<typeof computeApproveCardState>,
  defaultRoute: DecisionRoute,
  decide: (
    decision: "approved" | "changes",
    remark?: string,
    route?: DecisionRoute,
    force?: boolean,
  ) => Promise<unknown>,
) {
  const [confirmRoute, setConfirmRoute] = useState<DecisionRoute | null>(null)

  const handleDecision = (decision: "approved" | "changes", route?: DecisionRoute) => {
    if (decision === "approved" && state.waitsForAgents && state.changes === 0) {
      setConfirmRoute(route ?? defaultRoute)
      return
    }
    void decide(decision, undefined, route)
  }

  const handleApproveAnyway = () => {
    const route = confirmRoute ?? undefined
    setConfirmRoute(null)
    void decide("approved", undefined, route, state.reviewPending)
  }

  return {
    open: confirmRoute !== null,
    close: () => setConfirmRoute(null),
    handleDecision,
    handleApproveAnyway,
  }
}
