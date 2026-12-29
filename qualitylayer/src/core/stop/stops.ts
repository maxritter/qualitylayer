// The stops of a task: every stage of its factory that ends in the person's decision, or Plan and
// Verify for a task from before factories, or the findings of a review-only task.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun, StageSurface } from "../../factory-contracts.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import type { Task } from "../task/store.ts"
import { REVIEW_STOP, stopOf, stopPageName, stopPageOfFile } from "./names.ts"

export type Stop = {
  /** The factory's stage id, or the step's name for a task without a factory run. */
  id: string
  surface: StageSurface
  gate: string | null
  ask: string | null
  /** Code exists when the task stops here: its page can grow older than the code. */
  built: boolean
  /** The Plan exists when the task stops here: once checked, its page shows the Done means rows. */
  planned: boolean
  /** The factory wants no page drawn here. */
  noPage?: true
}

/** Whether the records can say what came of the build at this stop. */
export const hasResults = (task: Pick<Task, "stage">, stop: Pick<Stop, "built">): boolean =>
  stop.built && (task.stage === "verify" || task.stage === "shipped")

const step = (id: string, surface: StageSurface, built: boolean): Stop => ({
  id,
  surface,
  gate: null,
  ask: null,
  built,
  planned: true,
})

/** The stops of a factory's run, in the order the task meets them. */
export function stopsOfRun(run: ResolvedFactoryRun): Stop[] {
  if (run.pinnedSpec.background) return []
  const { stageOrder, stages } = run.pinnedSpec.blueprint
  const surfaces = stageOrder.map((id) => stages[id]?.surface)
  const plan = surfaces.indexOf("plan")
  const build = surfaces.indexOf("build")
  return stageOrder.flatMap((id, at): Stop[] => {
    const stage = stages[id]
    const gate = stage ? stopOf(stage) : null
    if (!stage || gate === null) return []
    return [
      {
        id,
        surface: stage.surface,
        gate: gate.id,
        ask: gate.prompt.trim() || null,
        built: stage.surface === "verify" || (build >= 0 && at > build),
        planned: plan >= 0 && at >= plan,
        ...(stage.noPage ? { noPage: true as const } : {}),
      },
    ]
  })
}

/** The task's own pinned run; null for a task without a factory. */
async function runOf(ctx: Ctx, task: Task): Promise<ResolvedFactoryRun | null> {
  if (task.layout !== "factory-v1") return null
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run !== null && run.runId === task.factory?.runId ? run : null
}

type TaskStops = { run: ResolvedFactoryRun | null; stops: Stop[] }

export async function taskStops(ctx: Ctx, task: Task): Promise<TaskStops> {
  if (task.type === "chat") return { run: null, stops: [] }
  if (task.type === "review")
    return {
      run: null,
      stops: [{ ...step(REVIEW_STOP, "stage", true), planned: false }],
    }
  const run = await runOf(ctx, task)
  return run === null
    ? { run, stops: [step("plan", "plan", false), step("verify", "verify", true)] }
    : { run, stops: stopsOfRun(run) }
}

/**
 * The artifact names the task's stops reserve: those pages stand at their stop, never among the
 * task's designs. A design that only looks like one (`page-layout`) keeps its place there.
 */
export async function reservedPages(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<ReadonlySet<string>> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  const ids = run === null ? ["plan", "verify", REVIEW_STOP] : stopsOfRun(run).map(({ id }) => id)
  return new Set(ids.map(stopPageName))
}

/** The stop the Plan's approval decides; null in a factory without one. */
export async function planStop(ctx: Ctx, task: Task): Promise<Stop | null> {
  return (await taskStops(ctx, task)).stops.find((stop) => stop.surface === "plan") ?? null
}

/** The stop the final approval decides; null in a factory without a Verify stop. */
export async function finalStop(ctx: Ctx, task: Task): Promise<Stop | null> {
  const { run, stops } = await taskStops(ctx, task)
  const verify = stops.filter((stop) => stop.surface === "verify")
  return verify.find((stop) => stop.id === run?.executingStageId) ?? verify.at(-1) ?? null
}

/** The stop the task stands at or works towards now: its running stage when that is one. */
export async function currentStop(ctx: Ctx, task: Task): Promise<Stop | null> {
  const { run, stops } = await taskStops(ctx, task)
  if (task.type === "review") return stops[0] ?? null
  const id = run === null ? task.stage : run.executingStageId
  return stops.find((stop) => stop.id === id) ?? null
}

/** The stop whose page this artifact file is; null for any other artifact of the task. */
export async function stopOfFile(ctx: Ctx, task: Task, file: string): Promise<Stop | null> {
  const name = stopPageOfFile(file)
  if (name === null) return null
  return (await taskStops(ctx, task)).stops.find((stop) => stopPageName(stop.id) === name) ?? null
}
