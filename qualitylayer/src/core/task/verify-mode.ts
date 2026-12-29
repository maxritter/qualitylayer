// Verify's mode for a task, read from its record: what the App, `next` and `status` show while a task is
// in Verify. Reading only: an exit that no longer stands does not count as asked here, and the verbs
// (`pendingExit`) remove its record.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { lastIteration, readBuildRecord } from "../docs/build-log.ts"
import type { VerifyExit } from "../engine-client/contract.ts"
import { buildOwnPaths } from "../gate/revision.ts"
import { revisionPaths } from "../git/revision-paths.ts"
import { secondMoved } from "../git/second-code.ts"
import { needKey, personNeeds, readNeeds } from "../need/need.ts"
import { readVerifyExit } from "../next/verify-exit-file.ts"
import { movedSinceChecks, proofByChecks } from "../step-proof.ts"
import { passStanding, readAssignment } from "../verification.ts"
import { type VerifyMode, verifyModeOf } from "./stages.ts"
import { readEvents, type Task } from "./store.ts"

/** Whether the exit still waits: a need it asks about is open, and the person has not changed the result since. */
export async function exitStands(ctx: Ctx, task: Task, exit: VerifyExit): Promise<boolean> {
  const open = personNeeds(await readNeeds(ctx, task))
  if (open.length === 0 || !open.every((need) => exit.needs.includes(needKey(need)))) return false
  return !(await readEvents(ctx, task))
    .slice(exit.seen)
    .some((e) => e.event === "plan_amended" && e.by === "user")
}

/** The mode of a task in Verify, or null for a task in any other stage. */
export async function readVerifyMode(ctx: Ctx, task: Task): Promise<VerifyMode | null> {
  if (task.stage !== "verify") return null
  const events = await readEvents(ctx, task)
  const exit = await readVerifyExit(ctx, task)
  const stands = exit !== null && (await exitStands(ctx, task, exit))
  const mode = verifyModeOf(events, stands)
  // A recheck pass still awaiting `check all` + `verify judge` has counted `last.result === "pass"`
  // without recording `verify_result { passed: true }` yet; report `checking` instead of stale `fixing`.
  if (mode === "fixing") {
    const last = lastIteration(await readBuildRecord(ctx, task))
    const withdrawnLatest = events.some(
      (e) => e.event === "verify_withdrawn" && e.iteration === task.iterations,
    )
    if (last?.result === "pass" && last.n === task.iterations && !withdrawnLatest) return "checking"
  }
  // A change by the task's own sessions withdraws its passed review (Max), whoever proved it.
  return mode === "yours" && !(await stillProven(ctx, task, events.length)) ? "rechecking" : mode
}

/**
 * Whether what turned the review to the person still proves the change as it stands: the recorded
 * checks where no reviewer was due, else the reviewer's pass.
 */
async function stillProven(ctx: Ctx, task: Task, seen: number): Promise<boolean> {
  const checked = await proofByChecks(ctx, task)
  if (checked !== null) return checked.open.length === 0
  if (await movedSinceChecks(ctx, task)) return false
  return !(await ownChangeSincePass(ctx, task, seen))
}

/** What `.git/HEAD` and the ref it names look like now: HEAD is read again only when this changes. */
async function headKey(ctx: Ctx, root: string): Promise<string | null> {
  try {
    const git = join(root, ".git")
    const head = (await ctx.fs.readFile(join(git, "HEAD"))).trim()
    const stamp = async (path: string) => {
      const info = await ctx.fs.stat?.(path).catch(() => null)
      return info ? `${info.mtimeMs}:${info.size}` : "-"
    }
    const ref = /^ref:\s*(\S+)/.exec(head)?.[1]
    if (ctx.fs.stat === undefined) return null
    return [
      head,
      ref ? await stamp(join(git, ref)) : "",
      await stamp(join(git, "packed-refs")),
    ].join("|")
  } catch {
    return null
  }
}

const heads = new Map<string, { key: string; sha: string }>()

/** HEAD's commit: one `git rev-parse HEAD`, cached on the HEAD and ref files. */
async function headCommit(ctx: Ctx, root: string): Promise<string | null> {
  const key = await headKey(ctx, root)
  const cached = heads.get(root)
  if (key !== null && cached?.key === key) return cached.sha
  const out = await ctx.git.run(root, ["rev-parse", "HEAD"]).catch(() => null)
  const sha = out?.code === 0 ? out.stdout.trim() : null
  if (sha !== null && key !== null) heads.set(root, { key, sha })
  return sha
}

const standings = new Map<string, { key: string; withdrawn: boolean }>()

/**
 * Whether the passed review no longer stands because the code moved since the judge ruled. No git
 * call while HEAD is the judged commit; once it moved, the pass rule (`passStanding`) decides, once
 * per HEAD and record.
 */
/**
 * `git status` of the task's own production files, empty when they are as committed. The server's
 * git keeps a status answer until a watched file changes (server/git-cache.ts), so an App poll
 * reuses it.
 */
async function ownFilesDirty(ctx: Ctx, task: Task): Promise<string> {
  const own = await buildOwnPaths(ctx, task).catch(() => null)
  if (own === null || own.length === 0) return ""
  const local = revisionPaths(task.repoRoot, own).local
  if (local.length === 0) return ""
  const status = await ctx.git
    .run(task.repoRoot, [
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
      "--",
      ...local.map((path) => `:(literal)${path}`),
      ":(exclude)docs/plans/**",
    ])
    .catch(() => null)
  return status?.code === 0 ? status.stdout : ""
}

async function passCacheKey(
  ctx: Ctx,
  task: Task,
  judged: string,
  seen: number,
): Promise<string | null> {
  const head = await headCommit(ctx, task.repoRoot)
  if (head === null) return null
  // HEAD is the judged commit: only the task's own files left changed uncommitted can withdraw it.
  const dirty = head === judged ? await ownFilesDirty(ctx, task) : ""
  if (head === judged && dirty === "") return null
  return `${head}|${dirty}|${seen}`
}

async function ownChangeSincePass(ctx: Ctx, task: Task, seen: number): Promise<boolean> {
  const receipt = await readAssignment(ctx, task)
  // A judge handed out after the pass and not ruled yet: Verify rechecks.
  if (receipt !== null && receipt.result !== "pass") return true
  // The code in the Plan's other repositories has a HEAD of its own.
  const second = await secondMoved(ctx, task, receipt?.secondCode, receipt?.combined === true)
  if (second.length > 0) return true
  const judged = receipt?.head
  const key = judged === undefined ? null : await passCacheKey(ctx, task, judged, seen)
  if (key === null) return false
  const cached = standings.get(task.runtimeDir)
  if (cached?.key === key) return cached.withdrawn
  const withdrawn = !(await passStanding(ctx, task)).stands
  standings.set(task.runtimeDir, { key, withdrawn })
  return withdrawn
}
