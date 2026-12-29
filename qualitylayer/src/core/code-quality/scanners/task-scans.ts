// A task's security scans: the files its build changed since the build began (its own records left
// out: they are redacted, not scanned), scanned once beside the project checks. The result is kept in
// the task's runtime folder for the Verify page and written as lines under `## Checks`.

import { basename, join, relative } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import type { SecondFiles } from "../../git/second-code.ts"
import { taskCommitDiff } from "../../git/task-diff.ts"
import { type WorkflowProjection, workflowChanges } from "../../git/workflow-changes.ts"
import type { Task } from "../../task/store.ts"
import { type ScanOptions, type ScanResult, scanChanges } from "./scan.ts"

export type TaskScans = {
  at: number
  head: string
  results: ScanResult[]
  candidate?: string
  /** `verify`'s own scans: shown on the page, while the Security review still runs fresh ones. */
  from?: "verify"
}

const recordPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "scans.json")

export type BuildChanges = { paths: string[]; owned: WorkflowProjection }

/** The same owned commits and recorded edits as Files; untracked files remain outside Verify scans. */
export async function changedByBuild(ctx: Ctx, task: Task): Promise<BuildChanges> {
  const committed = await taskCommitDiff(ctx, task)
  const owned = await workflowChanges(ctx, task, { metadata: true, current: false })
  const working = await ctx.git.run(task.repoRoot, ["diff", "--name-only", "-z", "HEAD", "--"])
  const tracked = new Set(working.code === 0 ? working.stdout.split("\0") : [])
  const recorded = owned.workingFiles.filter((path) => tracked.has(path))
  const own = relative(task.repoRoot, task.dir).replaceAll("\\", "/")
  return {
    paths: [...new Set([...(committed?.files ?? []), ...recorded])].filter(
      (path) => path !== "" && (own === "" || !path.startsWith(`${own}/`)),
    ),
    owned,
  }
}

const STATES: ScanResult["state"][] = ["findings", "not_checked", "clean", "not_needed", "off"]

/** One scan's results over several checkouts as one: a file of another one leads with its folder. */
function together(own: ScanResult, name: string, there: ScanResult): ScanResult {
  const named = <T extends { path?: string }>(row: T): T =>
    row.path === undefined ? row : { ...row, path: `${name}/${row.path}` }
  const findings = [...own.findings, ...there.findings.map(named)]
  const before = [...(own.before ?? []), ...(there.before ?? []).map(named)]
  const states = [own.state, there.state]
  const unread = findings.length === 0 && states.includes("not_checked")
  return {
    ...own,
    state: unread ? "not_checked" : (STATES.find((state) => states.includes(state)) ?? own.state),
    scanned: own.scanned + there.scanned,
    findings,
    ...(before.length > 0 ? { before } : {}),
    notChecked: [...own.notChecked, ...there.notChecked.map(named)],
    elapsedMs: Math.max(own.elapsedMs, there.elapsedMs),
  }
}

/** Scans the change in the task's own checkout, and in the Plan's other repositories, each from its base. */
export async function scanEverywhere(
  ctx: Ctx,
  own: { root: string; paths: readonly string[]; base: string | null },
  second: readonly SecondFiles[],
  options: ScanOptions,
): Promise<ScanResult[]> {
  let all = await scanChanges(ctx, own.root, own.paths, { ...options, since: own.base })
  for (const { root, files, base } of second) {
    if (files.length === 0) continue
    const there = await scanChanges(ctx, root, files, { ...options, since: base })
    all = all.map((one) => {
      const same = there.find(({ kind }) => kind === one.kind)
      return same ? together(one, basename(root), same) : one
    })
  }
  return all
}

/** Keeps what `verify` scanned, or could not, unless `check all` recorded its scans of this commit. */
export async function keepVerifyScans(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "repoRoot">,
  results: ScanResult[],
): Promise<void> {
  try {
    const head = (await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])).stdout.trim()
    const kept = await readTaskScans(ctx, task)
    if (kept !== null && kept.head === head && kept.from !== "verify") return
    const record: TaskScans = { at: ctx.clock.now(), head, results, from: "verify" }
    await ctx.fs.mkdir(task.runtimeDir)
    await ctx.fs.atomicWrite(recordPath(task), `${JSON.stringify(record, null, 2)}\n`)
  } catch {
    // The reply still says what ran; only the page goes without it.
  }
}

/** The last scans of the task, or null before any ran. */
export async function readTaskScans(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<TaskScans | null> {
  try {
    const value = JSON.parse(await ctx.fs.readFile(recordPath(task))) as TaskScans
    return Array.isArray(value.results) ? value : null
  } catch {
    return null
  }
}
