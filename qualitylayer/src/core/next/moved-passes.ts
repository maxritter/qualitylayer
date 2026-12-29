// What a build takes along to another checkout of its repository. A pass speaks of files, not of the
// folder they stood in: where the same files stand, it stands too.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type CheckRecord, readCheckRecords } from "../checks.ts"
import { codeNow } from "../done/runs.ts"
import { checkoutContent } from "../git/checkout-content.ts"
import { readStepRuns, type StepRun } from "../step-proof.ts"
import type { Task } from "../task/store.ts"

/**
 * Keeps the passes of the checkout the build left (its records now lie in `records`) that ran on the
 * very files that stand here, by a command that does not name the old folder. The rest runs again.
 */
export async function keepPassesOnMove(
  ctx: Ctx,
  task: Task,
  { from, records }: { from: string; records: string },
): Promise<void> {
  const before = { runtimeDir: records }
  const save = async (name: string, passes: (CheckRecord | StepRun)[], here: string | null) => {
    const kept = passes.filter(
      ({ exit, content, command }) => exit === 0 && content === here && !command.includes(from),
    )
    if (here !== null && kept.length > 0)
      await ctx.fs.atomicWrite(join(task.runtimeDir, name), `${JSON.stringify(kept)}\n`)
  }
  const files = await checkoutContent(ctx, task.repoRoot)
  await save("checks.json", await readCheckRecords(ctx, before), files)
  await save("step-runs.json", await readStepRuns(ctx, before), (await codeNow(ctx, task)).content)
}
