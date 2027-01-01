// `task start --factory` in a session whose task New task made without a factory of its own
// ("Automatic"): the agent's pick lands on that task instead of starting a second one.

import { readGate } from "../../core/gate/gate.ts"
import { startedPayload } from "../../core/next/start.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { readRun } from "../../core/run/registry.ts"
import { loadTask } from "../../core/task/store.ts"
import { repinTask } from "../../core/task/store-create.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { ParsedTaskStart } from "./task-start-args.ts"

/** Whether New task left the factory of this session's task to its agent. */
function leftToAgent(bound: Ctx): boolean {
  if (bound.managedRunPurpose !== "new-task") return false
  const run = readRun(bound.home, bound.env.get("QUALITYLAYER_RUN") ?? "")
  return run?.purpose.kind === "new-task" && run.purpose.automatic === true
}

/** Null where there is nothing to pick: another start, or a task that has a pick or a Plan to approve. */
export async function pickForRunTask(
  bound: Ctx,
  { factoryId }: ParsedTaskStart,
): Promise<Result<Record<string, unknown>> | null> {
  const slug = bound.env.get("QUALITYLAYER_TASK")
  if (factoryId === undefined || !slug || !leftToAgent(bound)) return null
  const repo = await resolveBoundRepo(bound)
  if (!repo.ok) return null
  const task = await loadTask(bound, repo.data, slug)
  if (task?.stage !== "plan" || task.factory?.why !== undefined) return null
  if ((await readGate(bound, task)) !== null) return null
  const picked = await repinTask(bound, repo.data, task, { factoryId })
  const { already: _, ...reply } = await startedPayload(bound, repo.data, picked, {
    created: false,
  })
  return ok(reply)
}
