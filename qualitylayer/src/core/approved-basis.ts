// What the person approved at the Plan gate, read the same way for every task: the Done means points,
// the document they live in, and, for a task started from an existing plan, the original that the
// approval also binds. Implement and Verify read the criteria through `doneMeansOf`, which this
// reader shares.

import type { Ctx } from "../ctx.ts"
import { type DonePoint, doneMeansOf } from "./docs/done-means.ts"
import { isForeign, ORIGINAL_FILE, originalDigest, readAdoption } from "./task/adoption.ts"
import { type Task, taskDocPath } from "./task/store.ts"

export type ApprovedBasis = {
  /** The Done means points, in their latest wording. */
  criteria: DonePoint[]
  /** The document that holds them: 01-plan.md. */
  criteriaFrom: string
  /** The person's original plan and its recorded digest; `intact` is false once its bytes changed. */
  original: { file: string; sha256: string; intact: boolean } | null
}

export async function approvedBasis(
  ctx: Ctx,
  task: Pick<Task, "dir" | "origin">,
): Promise<ApprovedBasis> {
  const criteria = await doneMeansOf(ctx, task)
  const criteriaFrom = taskDocPath(task, "plan")
  if (task.origin !== "existing-plan") return { criteria, criteriaFrom, original: null }
  const record = await readAdoption(ctx, task)
  const now = await originalDigest(ctx, task, record?.original.file)
  return {
    criteria,
    criteriaFrom,
    original:
      record === null
        ? { file: ORIGINAL_FILE, sha256: "missing", intact: false }
        : {
            file: record.original.file,
            sha256: record.original.sha256,
            intact: record.original.sha256 === now,
          },
  }
}

/** `shared`: the plan came from someone else. */
export type AdoptedOriginal = { file: string; sha256: string; intact: boolean; shared?: true }

/**
 * What the App needs to draw an adopted task truthfully: its original with whether it is still
 * intact. Empty for a planned task, so a summary can spread it unconditionally.
 */
export async function adoptionSummary(
  ctx: Ctx,
  task: Pick<Task, "dir" | "origin">,
): Promise<{ original?: AdoptedOriginal }> {
  if (task.origin !== "existing-plan") return {}
  const { original } = await approvedBasis(ctx, task)
  if (original === null) return {}
  const shared = isForeign(await readAdoption(ctx, task))
  return { original: { ...original, ...(shared ? { shared } : {}) } }
}
