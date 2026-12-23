import { toast } from "sonner"
import type { PlanHandover } from "../../core/config-values.ts"
import { type ItemAnswer, mainAction } from "../../core/items.ts"
import { agentName } from "../../core/live/liveness.ts"
import type { TaskAgentControls } from "../agent-window/task-controls.ts"
import type { Api, TaskDetail } from "../api.ts"
import { viewedStep } from "../model.ts"
import { runsInApp } from "../outside.ts"
import type { RunWindow, useOptionalRuns } from "../run-context.tsx"
import { seenAtGate } from "../steps/stop/seen-page.ts"
import { turnedMessage } from "./errors.ts"
import type { useTaskApproval } from "./useTaskApproval.ts"

function isPlanningPurpose(run: RunWindow, taskId: string) {
  if (run.pendingHandover?.task === taskId) return true
  if (run.purpose.kind === "task") {
    return run.purpose.phase === "planning" && run.purpose.task === taskId
  }
  return run.purpose.kind === "new-task" && run.task === taskId
}

function isTaskPlannerRun(run: RunWindow, taskId: string) {
  return run.agent !== "other" && Boolean(run.nativeSession) && isPlanningPurpose(run, taskId)
}

export function findTaskPlanner(
  runs: readonly RunWindow[] | undefined,
  taskId: string,
  planControls?: TaskAgentControls,
): RunWindow | null {
  if (!runs) return null
  const controlled = runs.find(
    (run) =>
      run.id === planControls?.run &&
      run.generation === planControls.generation &&
      run.nativeSession === planControls.nativeSession &&
      isTaskPlannerRun(run, taskId),
  )
  if (controlled) return controlled
  return (
    runs
      .filter((run) => isTaskPlannerRun(run, taskId))
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .at(0) ?? null
  )
}

export function resolvePlannerReason(planner: RunWindow | null): string | null {
  if (planner === null) return "No planning session of this task in the App"
  const ended = planner.status === "stopped" || planner.status === "failed"
  if (ended) return planner.canResume ? null : "The planning session cannot be resumed here"
  return null
}

export function resolveBuildHereReason(task: TaskDetail, plannerReason: string | null) {
  if (task.stage !== "plan" || task.archived || task.handedBack) {
    return "The Plan is not waiting for approval"
  }
  if (!runsInApp(task) || task.outside) return "Planned in your own agent"
  return plannerReason
}

export function pendingHandoverNotice(planner: RunWindow | null, taskId: string): string | null {
  if (planner?.status !== "running") return null
  const pending = planner.pendingHandover
  if (!pending || pending.task !== taskId || pending.error) return null
  return pending.mode === "fresh"
    ? "Approved · starting fresh build when this turn finishes"
    : `Approved · ${agentName(planner.agent)} builds here when this turn finishes`
}

type HandoffApproval = Pick<ReturnType<typeof useTaskApproval>, "openBuildChoice">

/**
 * Approve the Plan and run the server-owned handover (in-place continuation or fresh build).
 * Never kills or interrupts an active planning turn: when busy, the server persists durable
 * `pendingHandover` + `pending-wake.json` and transitions automatically at turn end.
 */
export async function runInAppHandover({
  api,
  task,
  view,
  answers,
  flush,
  windows,
  reload,
  approval,
  remark,
  handover,
}: {
  api: Pick<Api, "gate">
  task: TaskDetail
  view: string
  answers: Record<string, ItemAnswer>
  flush: () => Promise<void>
  windows: ReturnType<typeof useOptionalRuns>
  reload: () => void
  approval: HandoffApproval
  remark?: string
  handover: PlanHandover
}): Promise<boolean> {
  await flush()
  const sent = await api.gate(task.id, "approved", remark, task.gate?.id, undefined, {
    handover,
    ...seenAtGate(task),
  })
  reload()
  void windows?.refresh()
  if (sent.turned === true) {
    const asked = mainAction(
      (task.items ?? []).filter((item) => item.step === viewedStep(view)),
      answers,
    ).changes
    toast.success(turnedMessage(sent.sent, asked))
    return false
  }
  if (sent.wake?.status === "queued-for-turn-end") {
    toast.success(
      handover === "fresh"
        ? "Plan approved · starting fresh build when this turn finishes"
        : "Plan approved · continuing when this turn finishes",
    )
    return true
  }
  if (sent.wake?.status === "queued-for-external") {
    approval.openBuildChoice(remark)
    return true
  }
  toast.success(
    sent.sent !== undefined
      ? `Approved, with ${sent.sent} ${sent.sent === 1 ? "answer" : "answers"} for the agent`
      : "Approved",
  )
  return true
}

export async function runBuildInTerminal({
  api,
  task,
  view,
  answers,
  flush,
  reload,
  agent,
  remark,
  options,
}: {
  api: Pick<Api, "buildHere">
  task: TaskDetail
  view: string
  answers: Record<string, ItemAnswer>
  flush: () => Promise<void>
  reload: () => void
  agent: TaskDetail["outside"] extends infer O ? (O extends { agent: infer A } ? A : never) : never
  remark?: string
  options?: { compact?: boolean }
}): Promise<boolean> {
  await flush()
  const sent = await api.buildHere(task.id, {
    gateId: task.gate?.id,
    ...seenAtGate(task),
    agent,
    ...(options?.compact === true ? { compact: true } : {}),
    ...(remark !== undefined ? { remark } : {}),
  })
  reload()
  if (sent.decision !== "approved") {
    const asked = mainAction(
      (task.items ?? []).filter((item) => item.step === viewedStep(view)),
      answers,
    ).changes
    toast.success(
      sent.turned === true ? turnedMessage(sent.sent, asked) : "Changes sent to the agent",
    )
    return false
  }
  return true
}
