// Files of the task that no edit record ties to it: an agent may send no edit hooks, and one that does
// can still write a file through a script whose path no hook can read. They go into the approved commit
// like the rest, so the person always sees them, with a note that says how they came.

import { basename } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { FINAL, readGate } from "../gate/gate.ts"
import type { WalkFile } from "../review/walkthrough.ts"
import type { Task } from "../task/store.ts"
import { buildBase } from "./base.ts"
import { isPlanPath } from "./changes.ts"
import { secondChanges } from "./implement-repository.ts"
import { foreignEdits } from "./session-edits.ts"
import { buildOwnPaths } from "./task-change.ts"
import { workingTreeDiffSummary } from "./verify-range.ts"
import { type Candidate, type Checkout, liveCandidates, livePartsOf } from "./workflow-live.ts"
import type { OwnedPart } from "./workflow-parts.ts"
import { groupFiles } from "./workflow-view.ts"

/** Verify's checkout is the change; once approved, only while it still stands at the approved commit. */
async function checkoutIsTheChange(ctx: Ctx, task: Task): Promise<boolean> {
  if (task.stage === "implement" || task.stage === "verify") return true
  if (task.stage !== "shipped") return false
  const gate = await readGate(ctx, task)
  const head = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  return gate?.target === FINAL && gate.head !== undefined && gate.head === head.stdout.trim()
}

/** The changed paths that are the task's (`buildOwnPaths`, as the commit takes them) and not traced yet. */
async function untracedPaths(
  ctx: Ctx,
  task: Task,
  checkout: Checkout,
  base: string | null,
  traced: ReadonlySet<string>,
): Promise<string[]> {
  const own = checkout.root === task.repoRoot ? await buildOwnPaths(ctx, task) : null
  const all = own ?? (await workingTreeDiffSummary(ctx, checkout.root, base)).allFiles
  const open = all.filter((path) => !traced.has(`${checkout.prefix}${path}`) && !isPlanPath(path))
  if (open.length === 0 || own !== null) return open
  const others = await foreignEdits(ctx, checkout, task.slug, open, true)
  return open.filter((path) => others[path] === undefined)
}

/**
 * The untraced files with their parts, read from the checkout against the build's base. A file
 * already changed before the build and untouched since is left out; `pending` names it already.
 */
export async function untracedFiles(
  ctx: Ctx,
  task: Task,
  traced: readonly WalkFile[],
  pending: Map<string, string>,
  options: { patches: boolean },
): Promise<{ files: WalkFile[]; parts: OwnedPart[] }> {
  const none = { files: [], parts: [] }
  if (!(await checkoutIsTheChange(ctx, task))) return none
  const known = new Set(traced.flatMap((file) => (file.from ? [file.path, file.from] : file.path)))
  const checkouts: [Checkout, string | null][] = [
    [{ root: task.repoRoot, id: task.repoId, prefix: "" }, await buildBase(ctx, task)],
  ]
  for (const { root, id, base } of await secondChanges(ctx, task).catch(() => []))
    checkouts.push([{ root, id, prefix: `${basename(root)}/` }, base])
  const rows: Candidate[] = []
  for (const [checkout, base] of checkouts) {
    const paths = await untracedPaths(ctx, task, checkout, base, known)
    rows.push(...(await liveCandidates(ctx, task, checkout, paths, base ?? "HEAD")))
  }
  if (rows.length === 0) return none
  const parts = await livePartsOf(ctx, task, rows, pending, options)
  return { files: groupFiles(parts).map((file) => ({ ...file, untraced: true })), parts }
}
