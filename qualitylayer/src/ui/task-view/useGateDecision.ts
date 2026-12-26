import { type RefObject, useRef, useState } from "react"
import { toast } from "sonner"
import { type ItemAnswer, mainAction } from "../../core/items.ts"
import { type Api, ApiError, type TaskDetail } from "../api.ts"
import { personVerify, reviewGate, viewedStep } from "../model.ts"
import { questionError } from "./errors.ts"
import {
  type BuildApprovalRecord,
  type GateShip,
  notifyGateOutcome,
  submitGateDecision,
} from "./task-approval-helpers.ts"
import type { Foreground } from "./useTaskApproval.ts"

export type GateDecisionDeps = {
  api: Pick<Api, "gate">
  task: TaskDetail
  view: string
  answers: Record<string, ItemAnswer>
  flush: () => Promise<void>
  clear: () => void
  reload: () => void
  foreground: RefObject<Foreground>
  mounted: RefObject<boolean>
  openStart: () => void
  openBuildChoice: (remark?: string) => void
  buildApproval: RefObject<BuildApprovalRecord | null>
}

function finalizeGateOutcome({
  sent,
  decision,
  confirmingBuild,
  origin,
  deps,
}: {
  sent: Awaited<ReturnType<Api["gate"]>>
  decision: "approved" | "changes"
  confirmingBuild: boolean
  origin: Foreground
  deps: GateDecisionDeps
}) {
  const { task, clear, reload, foreground, mounted, openStart, buildApproval } = deps
  clear()
  const approvedPlan = decision === "approved" && sent.turned !== true
  if (confirmingBuild && approvedPlan && buildApproval.current?.task === task.id) {
    buildApproval.current.approved = true
  }
  const sameView = mounted.current && foreground.current === origin
  if (approvedPlan && task.stage === "plan" && sameView) openStart()
  reload()
  return !(confirmingBuild && sent.turned === true)
}

async function runGateTransaction({
  deps,
  decision,
  remark,
  ship,
  confirmingBuild,
  origin,
}: {
  deps: GateDecisionDeps
  decision: "approved" | "changes"
  remark?: string
  ship?: GateShip
  confirmingBuild: boolean
  origin: Foreground
}) {
  const asked = mainAction(
    (deps.task.items ?? []).filter((item) => item.step === viewedStep(deps.view)),
    deps.answers,
  ).changes
  await deps.flush()
  // An approval of the change in the App never pushes; Create pull request… does, on a click of its own.
  const only = decision === "approved" && deps.task.stage === "verify" ? "only" : undefined
  const sent = await submitGateDecision({
    api: deps.api,
    task: deps.task,
    decision,
    remark,
    ship: ship ?? only,
    ...(confirmingBuild && decision === "approved" && deps.task.stage === "plan"
      ? { handover: "manual" as const }
      : {}),
  })
  notifyGateOutcome(sent, decision, asked)
  return finalizeGateOutcome({ sent, decision, confirmingBuild, origin, deps })
}

/** A browser that may only watch is told so: trying again would not help. */
const refusalWords = (task: TaskDetail, cause: unknown, message: string) =>
  personVerify(task) && !(cause instanceof ApiError && cause.status === 403)
    ? "Approval not saved. Your review is kept."
    : message

async function executeGateDecision({
  deps,
  decision,
  remark,
  ship,
  confirmingBuild,
  deciding,
  decisionFailure,
  setBusy,
  setDecisionError,
}: {
  deps: GateDecisionDeps
  decision: "approved" | "changes"
  remark?: string
  ship?: GateShip
  confirmingBuild: boolean
  deciding: RefObject<boolean>
  decisionFailure: RefObject<string | null>
  setBusy: (busy: boolean) => void
  setDecisionError: (message: string | null) => void
}): Promise<boolean | undefined> {
  const origin = deps.foreground.current
  if (decision === "approved" && deps.task.stage === "plan" && !confirmingBuild) {
    deps.openBuildChoice(remark)
    return undefined
  }
  const review = reviewGate(deps.task)
  if (decision === "changes" && (review === null || review.settled)) {
    toast.success("Feedback sent. The agent applies it on its next step")
    return true
  }
  if (deciding.current) return false
  deciding.current = true
  setBusy(true)
  setDecisionError(null)
  decisionFailure.current = null
  try {
    return await runGateTransaction({ deps, decision, remark, ship, confirmingBuild, origin })
  } catch (cause) {
    const message = questionError(cause)
    decisionFailure.current = message
    deps.reload()
    // The dialog that starts the build says it itself.
    if (!confirmingBuild) {
      setDecisionError(message)
      toast.error(refusalWords(deps.task, cause, message))
    }
    return false
  } finally {
    deciding.current = false
    setBusy(false)
  }
}

export function useGateDecision(deps: GateDecisionDeps) {
  const [busy, setBusy] = useState(false)
  const deciding = useRef(false)
  const [decisionError, setDecisionError] = useState<string | null>(null)
  const decisionFailure = useRef<string | null>(null)

  const decide = (
    decision: "approved" | "changes",
    remark?: string,
    ship?: GateShip,
    confirmingBuild = false,
  ) =>
    executeGateDecision({
      deps,
      decision,
      remark,
      ship,
      confirmingBuild,
      deciding,
      decisionFailure,
      setBusy,
      setDecisionError,
    })

  const takeDecisionFailure = () => {
    if (decisionFailure.current !== null) setDecisionError(null)
    return decisionFailure.current
  }

  return { busy, decisionError, decisionFailure, decide, takeDecisionFailure }
}
