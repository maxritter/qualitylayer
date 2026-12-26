// The approved files no commit holds yet (landing-change.ts): which they are now, whether they still
// hold what was approved, and one value for what they hold.

import { createHash } from "node:crypto"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { dirtyPaths, literal } from "./change-paths.ts"
import { type Contents, contentsNow, differing, missingIn } from "./file-contents.ts"
import { type LandingRecord, onBase } from "./landing-record.ts"

export const openOf = (record: LandingRecord) => record.change?.open ?? {}

/** Approved files wait for a commit. */
export const waitsForCommit = (record: LandingRecord): boolean =>
  Object.keys(openOf(record)).length > 0

/**
 * The approved files no commit holds yet. `gone`: the checkout has none of them changed any more.
 * `changed`: the ones that hold something else now, and `now` naming exactly that, for the approval.
 */
export type Uncommitted = { files: string[]; gone: boolean; changed?: string[]; now?: string }

export async function uncommittedOf(
  ctx: Ctx,
  task: Task,
  record: LandingRecord,
  tip: string | null,
): Promise<Uncommitted | null> {
  if (!waitsForCommit(record)) return null
  const head = onBase(record) ? record.approvedHead : (tip ?? record.approvedHead)
  const files =
    (await missingIn(ctx, task.repoRoot, head, openOf(record))) ?? Object.keys(openOf(record))
  if (files.length === 0) return null
  const still = await dirtyPaths(ctx, task.repoRoot, literal(files))
  const gone = still.length === 0
  // Read once: what is named here is what the files are said to hold.
  const now = gone ? {} : await contentsNow(ctx, task.repoRoot, Object.keys(openOf(record)))
  const changed = gone ? [] : differing(now, openOf(record))
  return {
    files: files.sort((a, b) => a.localeCompare(b)),
    gone,
    ...(changed.length > 0 ? { changed, now: filesValue(now) } : {}),
  }
}

/** One value for what these files hold: `files:<sha256>`. */
export function filesValue(open: Contents): string {
  const rows = Object.entries(open).sort(([a], [b]) => (a < b ? -1 : 1))
  return `files:${createHash("sha256").update(JSON.stringify(rows)).digest("hex")}`
}
