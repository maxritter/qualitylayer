import { AGENT_NAMES, isNativeAgent } from "../core/agents/ids.ts"
import { type DocRole, folderDoc, roleOf } from "../core/docs/names.ts"
import { promptStageOf } from "../core/factory-runtime/stage-hold.ts"
import { FLOW_STEPS, type FlowStepId, flowStepOf, isAutonomousBuildStage } from "../core/flow.ts"
import { launchAgent, stagePrompt } from "../core/run/launch-spec.ts"
import type { Stage, VerifyMode } from "../core/task/stages.ts"
import type { TaskSummary } from "./api.ts"

export type Filed = Pick<TaskSummary, "files">

export const fileOf = (task: Filed, role: DocRole): string =>
  task.files.find((f) => f.role === role)?.name ?? ""

export const PLAN_GATES = [folderDoc("plan")]

export type AgentInfo = { id: string; name: string }

export function agentInfo(id: string | undefined): AgentInfo {
  return isNativeAgent(id)
    ? { id, name: AGENT_NAMES[id] }
    : { id: id ?? "unknown", name: "Your agent" }
}

export const WAIT_FRESH_MS = 90_000
export const QUIET_AFTER_MS = 10 * 60_000

export function resumeCommand(
  task: Pick<TaskSummary, "slug" | "stage" | "session" | "factory"> &
    Partial<Pick<TaskSummary, "answers">>,
): string {
  const stage = promptStageOf(task)
  return stagePrompt(launchAgent(task.session?.agent), task.slug, stage, task.answers)
}

export function agentQuiet(task: TaskSummary, now = Date.now()): boolean {
  return task.session !== null && !isClosed(task) && now - task.session.heartbeat > QUIET_AFTER_MS
}

export function agentWaiting(task: TaskSummary, now = Date.now()): boolean {
  const s = task.session
  return s !== null && s.state === "waiting" && now - s.heartbeat < WAIT_FRESH_MS
}

export function checkoutName(task: TaskSummary): string {
  return task.session?.checkout.split(/[\\/]/).filter(Boolean).pop() ?? ""
}

export function taskTag(task: Pick<TaskSummary, "type">): string | null {
  if (task.type === "chat") return "Chat"
  if (task.type === "bugfix") return "bug fix"
  return null
}

const closedStages: Stage[] = ["shipped", "abandoned"]

export const isEarlier = (task: Pick<TaskSummary, "earlier">): boolean => task.earlier === true
export const isClosed = (task: TaskSummary) => closedStages.includes(task.stage) || isEarlier(task)

type Moded = Pick<TaskSummary, "stage" | "verifyMode">

export const verifyModeOf = (task: Moded): VerifyMode | null =>
  task.stage === "verify" ? (task.verifyMode ?? "checking") : null

export const personVerify = (task: Moded): boolean => {
  const mode = verifyModeOf(task)
  return mode === "yours" || mode === "rechecking"
}

export const inReview = (task: Moded): boolean => task.stage === "shipped" || personVerify(task)

export const autonomous = (task: Moded): boolean =>
  isAutonomousBuildStage(task.stage, verifyModeOf(task) ?? undefined)

export const fixingVerify = (task: Moded): boolean => verifyModeOf(task) === "fixing"

export function reviewGate(
  task: Pick<TaskSummary, "gate">,
): NonNullable<TaskSummary["gate"]> | null {
  return task.gate
}

export function gateDocs(task: TaskSummary): string[] {
  const g = reviewGate(task)
  if (g === null) return []
  return g.targets !== undefined && g.targets.length > 0 ? g.targets : [g.target]
}

export function pendingGate(task: TaskSummary): string | null {
  const g = reviewGate(task)
  return g !== null && g.decision === "pending" && !g.settled ? g.target : null
}

export function decidedGate(task: TaskSummary): { target: string; decision: string } | null {
  const g = reviewGate(task)
  return g !== null && g.decision !== "pending" && !g.settled
    ? { target: g.target, decision: g.decision }
    : null
}

export const stepIndex = (id: FlowStepId) => FLOW_STEPS.findIndex((step) => step.id === id)
export const stepLabel = (id: FlowStepId) => FLOW_STEPS[stepIndex(id)]?.label ?? id

export function positionOf(task: TaskSummary): number {
  if (task.stage === "shipped") return FLOW_STEPS.length
  if (task.stage === "plan" && task.action === "implement") return stepIndex("implement")
  const step = flowStepOf(task.stage)
  return step === null ? -1 : stepIndex(step)
}

export function stepView(task: Filed, step: FlowStepId): string {
  switch (step) {
    case "plan":
      return fileOf(task, "plan")
    case "implement":
      return "checkpoint"
    case "verify":
      return "verify"
  }
}

/** The task's pull request as a page of its own, opened from Verify and Files; its tab is Verify's. */
export const PULL_REQUEST_VIEW = "pull-request"

export function viewedStep(view: string): FlowStepId | null {
  const role = roleOf(view)
  if (role !== null) return role
  if (view === "implement" || view === "checkpoint") return "implement"
  if (view === "verify" || view === PULL_REQUEST_VIEW) return "verify"
  return null
}

/** The step a view's cards belong to: a factory's own stage stands on the one the task is at. */
export const standingStep = (task: Pick<TaskSummary, "stage">, view: string): FlowStepId | null =>
  viewedStep(view) ?? (view.startsWith("stage:") ? flowStepOf(task.stage) : null)

export type StepPhase = "past" | "now" | "future"

export function stepPhase(task: TaskSummary, view: string): StepPhase {
  const viewed = viewedStep(view)
  const at = positionOf(task)
  if (viewed === null || at < 0) return "now"
  const index = stepIndex(viewed)
  if (task.stage === "shipped" && viewed === "verify") return "now"
  return index < at ? "past" : index > at ? "future" : "now"
}
