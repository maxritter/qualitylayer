import type { ItemAnswer } from "../../core/items.ts"
import type { TaskAgentControls } from "../agent-window/task-controls.ts"
import type { Api, TaskDetail } from "../api.ts"
import type { useOptionalRuns } from "../run-context.tsx"
import { buildRunForTask } from "../runs-api.ts"
import {
  findTaskPlanner,
  pendingHandoverNotice,
  resolveBuildHereReason,
  resolvePlannerReason,
  runBuildInTerminal,
  runInAppHandover,
} from "./build-handoff-helpers.ts"
import type { useTaskApproval } from "./useTaskApproval.ts"

type BuildHandoff = {
  api: Pick<Api, "config" | "buildHere" | "gate">
  task: TaskDetail
  view: string
  windows: ReturnType<typeof useOptionalRuns>
  planControls?: TaskAgentControls
  answers: Record<string, ItemAnswer>
  flush: () => Promise<void>
  reload: () => void
  approval: Pick<ReturnType<typeof useTaskApproval>, "openBuildChoice">
}

/** Continues the approved Plan via server-owned in-place promotion, fresh build, or waiting terminal. */
export function useBuildHandoff({
  api,
  task,
  view,
  windows,
  planControls,
  answers,
  flush,
  reload,
  approval,
}: BuildHandoff) {
  const planner = findTaskPlanner(windows?.runs, task.id, planControls)
  const plannerReason = resolvePlannerReason(planner)
  const buildHereReason = resolveBuildHereReason(task, plannerReason)
  const buildRunning =
    windows?.runs.some((run) => buildRunForTask(run, task.id) && !run.pendingHandover) ?? false

  const buildHere = async (
    remark?: string,
    options?: { compact?: boolean; handover?: "continue" | "fresh" },
  ) => {
    const handover = options?.handover ?? task.planHandover ?? "continue"
    if (handover === "continue" && (buildHereReason !== null || planner === null)) {
      throw new Error(buildHereReason ?? "No planning session of this task in the App")
    }
    return runInAppHandover({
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
    })
  }

  // A planner in the person's terminal that waits on this approval: the App records the route
  // (its session, this gate) before the approval, and that session builds it next.
  const terminalPlanner =
    task.stage === "plan" && task.outside?.phase === "planning" ? task.outside : null
  const buildInTerminal = (remark?: string, options?: { compact?: boolean }) =>
    runBuildInTerminal({
      api,
      task,
      view,
      answers,
      flush,
      reload,
      agent: terminalPlanner?.agent ?? null,
      remark,
      options,
    })

  // Durable server-side waiting notice (persists across reloads until the planner finishes its turn).
  const waitingHere = buildRunning ? null : pendingHandoverNotice(planner, task.id)
  return {
    planner,
    buildHereReason,
    waitingHere,
    buildHere,
    terminalPlanner,
    buildInTerminal,
  }
}
