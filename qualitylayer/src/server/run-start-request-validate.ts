import { isNativeAgent, validModelId } from "../core/agents/ids.ts"
import { AGENT_OWN } from "../core/agents/model-values.ts"
import { type ExtraPlanner, validatePlanners } from "../core/review/planners.ts"
import type { StartRequest } from "../core/run/contracts.ts"
import { AGENT_CAPABILITIES } from "../core/run/launch-spec.ts"
import { validSize } from "../core/run/protocol.ts"

export function validateAllocation(v: StartRequest): void {
  if (
    v.allocateTask !== undefined &&
    (typeof v.allocateTask !== "boolean" ||
      v.purpose.kind !== "new-task" ||
      !isNativeAgent(v.agent))
  )
    throw new Error("Task allocation is only available for a new native planning run")
}

export function validateCheckout(v: StartRequest): void {
  if (v.cwd !== undefined && (typeof v.cwd !== "string" || !v.cwd || v.cwd.includes("\0")))
    throw new Error("Invalid checkout")
  if (v.worktreePath === undefined) return
  if (v.works !== "worktree") throw new Error("Invalid worktree path")
  const invalid =
    typeof v.worktreePath !== "string" ||
    !v.worktreePath ||
    /[\0\r\n]/.test(v.worktreePath) ||
    v.worktreePath.length > 4096
  if (invalid) throw new Error("Invalid worktree path")
}

export function validateResume(v: StartRequest): void {
  if (v.purpose.kind === "task" && v.purpose.phase !== undefined && v.purpose.phase !== "planning")
    throw new Error("Invalid task launch phase")
  if (v.resumeNative === undefined) return
  const invalid = "Only a task's native agent session can be resumed here"
  if (
    v.purpose.kind !== "task" ||
    !isNativeAgent(v.agent) ||
    AGENT_CAPABILITIES[v.agent].resume === null
  )
    throw new Error(invalid)
  if (typeof v.resumeNative !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(v.resumeNative))
    throw new Error(invalid)
}

export function validateLaunchChoices(v: StartRequest): void {
  if (v.works !== undefined && !["checkout", "branch", "worktree"].includes(v.works))
    throw new Error("Invalid works choice")
  for (const key of ["confirmBypass", "startAnyway"] as const)
    if (v[key] !== undefined && typeof v[key] !== "boolean") throw new Error(`Invalid ${key}`)
}

const validColorChannel = (n: number): boolean => Number.isInteger(n) && n >= 0 && n <= 0xffffff

export function validateAppearance(v: StartRequest): void {
  if (!validSize(v.cols ?? 80, v.rows ?? 24)) throw new Error("Invalid terminal size")
  if (v.colors === undefined) return
  if (!v.colors || ![v.colors.fg, v.colors.bg, v.colors.cursor].every(validColorChannel))
    throw new Error("Invalid terminal colors")
}

export function validateWorkers(v: StartRequest): void {
  if (v.workers === undefined) return
  if (typeof v.workers !== "string") throw new Error("Invalid workers model")
  const valid = isNativeAgent(v.agent)
    ? v.workers === AGENT_OWN || validModelId(v.agent, v.workers)
    : /^[a-z0-9][a-z0-9._-]{0,63}$/.test(v.workers)
  if (!valid) throw new Error("Invalid workers model")
}

/**
 * A start's extra planners, checked as `task start --planners` checks them: a feature task's
 * planning only, at most two, each agent once and not the run's own, at an effort it takes.
 * Whether each can run on this computer is checked when the run starts.
 */
export function parsePlannersChoice(v: StartRequest): ExtraPlanner[] {
  const planning =
    (v.purpose.kind === "new-task" && v.allocateTask === true) ||
    (v.purpose.kind === "task" && v.purpose.phase === "planning")
  if (!planning || !isNativeAgent(v.agent))
    throw new Error("Extra planners start with a native planning run for a new or waiting task")
  if (
    v.purpose.kind === "new-task" &&
    v.purpose.type !== undefined &&
    v.purpose.type !== "feature"
  ) {
    throw new Error(
      `Extra planners are for feature tasks, not a ${v.purpose.type === "bugfix" ? "bug fix" : "Chat"}`,
    )
  }
  const planners = validatePlanners(v.planners, v.agent)
  if (typeof planners === "string") throw new Error(planners)
  return planners
}
