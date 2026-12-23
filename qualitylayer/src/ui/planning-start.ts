import { usableLastStart } from "../core/config-rules.ts"
import { type Config, type PlanningLaunch, planningLaunchOf } from "../core/config-values.ts"
import type { RunWindow } from "./run-context.tsx"

function isPlanningPurpose(purpose: RunWindow["purpose"]): boolean {
  if (purpose.kind === "new-task") return true
  return purpose.kind === "task" && purpose.phase === "planning"
}

function isRetainedPlanningRun(candidate: RunWindow, task: string | undefined): boolean {
  if (task !== undefined && candidate.task !== task) return false
  if (candidate.startPhase !== "ready" || candidate.status === "failed") return false
  return isPlanningPurpose(candidate.purpose)
}

/** The agent, model and permissions a run was started with. */
function startOf(run: RunWindow | undefined): PlanningLaunch | null {
  if (!run?.settings) return null
  return planningLaunchOf({
    ...(Number.isFinite(Date.parse(run.startedAt)) ? { at: Date.parse(run.startedAt) } : {}),
    agent: run.agent,
    model: run.settings.model ?? "",
    effort: run.settings.effort ?? "",
    perm: run.settings.perm,
    permMode: run.settings.permMode ?? "",
    runWhere: "app",
    works: run.worktreePath ? "worktree" : run.branch ? "branch" : "checkout",
  })
}

/** Older tasks can retain their successful planning setup in a native run. */
export function retainedPlanningStart(
  task: string | undefined,
  runs: readonly RunWindow[],
): PlanningLaunch | null {
  const run = runs
    .filter((candidate) => isRetainedPlanningRun(candidate, task))
    .sort((a, b) =>
      task ? b.updatedAt.localeCompare(a.updatedAt) : b.startedAt.localeCompare(a.startedAt),
    )[0]
  return startOf(run)
}

// The newer of the last start a run kept and the one the settings remember.
export function rememberedStart(
  config: Config,
  runs: readonly RunWindow[],
): PlanningLaunch | undefined {
  // A run's kept model is checked as the settings' own last start is: a retired one is not reused.
  const latest = usableLastStart(
    retainedPlanningStart(undefined, runs),
    config.planning.defaults,
    config.addedModels,
  )
  return (
    (latest && (latest.at ?? 0) > (config.planning.lastStart?.at ?? 0)
      ? latest
      : config.planning.lastStart) ?? undefined
  )
}

/** The agent last picked for a new task or a factory change, whichever is newer. */
export function lastPickedStart(
  config: Config,
  runs: readonly RunWindow[],
): PlanningLaunch | undefined {
  const task = rememberedStart(config, runs)
  const run = runs
    .filter((each) => each.purpose.kind === "factory" && each.startPhase === "ready")
    .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0]
  const factory = usableLastStart(startOf(run), config.planning.defaults, config.addedModels)
  return factory && (factory.at ?? 0) > (task?.at ?? 0) ? factory : task
}
