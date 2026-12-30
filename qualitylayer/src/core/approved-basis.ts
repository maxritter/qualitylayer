// What the App shows of a task started from an existing plan: the original, which the approval also
// binds, and whether it is still as it was.

import type { Ctx } from "../ctx.ts"
import { isForeign, ORIGINAL_FILE, originalDigest, readAdoption } from "./task/adoption.ts"
import type { Task } from "./task/store.ts"

/** `intact` is false once the original's bytes changed; `shared`: the plan came from someone else. */
export type AdoptedOriginal = { file: string; sha256: string; intact: boolean; shared?: true }

/** Empty for a planned task, so a summary can spread it unconditionally. */
export async function adoptionSummary(
  ctx: Ctx,
  task: Pick<Task, "dir" | "origin">,
): Promise<{ original?: AdoptedOriginal }> {
  if (task.origin !== "existing-plan") return {}
  const record = await readAdoption(ctx, task)
  if (record === null)
    return { original: { file: ORIGINAL_FILE, sha256: "missing", intact: false } }
  const { file, sha256 } = record.original
  const intact = sha256 === (await originalDigest(ctx, task, file))
  return { original: { file, sha256, intact, ...(isForeign(record) ? { shared: true } : {}) } }
}
