import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { roundFile } from "../factory-runtime/background.ts"
import type { RepoRef } from "../paths.ts"
import { followsOpenPullRequest } from "../ship/pr-open.ts"
import { boundSlug, claimedByOthers, sessionKey } from "./binding.ts"
import { TERMINAL_STAGES } from "./stages.ts"
import type { Task } from "./store.ts"
import { listTasks, loadTask } from "./store-identity.ts"
import { otherCheckoutOf } from "./store-lost-identity.ts"

async function isOpen(ctx: Ctx, t: Task): Promise<boolean> {
  if (TERMINAL_STAGES.includes(t.stage) && !(await followsOpenPullRequest(ctx, t))) return false
  return !(await ctx.fs.exists(join(t.runtimeDir, "archived.json")))
}

async function openTasksIn(ctx: Ctx, repo: RepoRef): Promise<Task[]> {
  const open: Task[] = []
  for (const t of await listTasks(ctx, repo)) if (await isOpen(ctx, t)) open.push(t)
  return open
}

/** Whether a task this checkout does not hold is open in another one (a build that moved). */
async function openElsewhere(ctx: Ctx, repo: RepoRef, slug: string): Promise<boolean> {
  const root = await otherCheckoutOf(ctx, repo, slug)
  const task = root === null ? null : await loadTask(ctx, { ...repo, root }, slug)
  return task !== null && (await isOpen(ctx, task))
}

/**
 * The tasks a session may be on without naming one: a background run is only its own agent's. An agent
 * that names no session finds the run it started itself, never a round a schedule started.
 */
async function withoutOthersRounds(
  ctx: Ctx,
  tasks: Task[],
  key: string | null,
  bound: string | null,
): Promise<Task[]> {
  const mine: Task[] = []
  for (const t of tasks) {
    const own = t.slug === bound || (key === null && !(await ctx.fs.exists(roundFile(t))))
    if (!t.factory?.background || own) mine.push(t)
  }
  return mine
}

async function pickOpenTaskByContext(
  ctx: Ctx,
  repo: RepoRef,
  tasks: Task[],
  key: string | null,
): Promise<Task | null> {
  const bound = key !== null ? boundSlug(ctx, repo.id, key) : null
  const open = await withoutOthersRounds(ctx, tasks, key, bound)
  if (open.length === 0) return null
  const mine = open.find((t) => t.slug === bound)
  if (mine !== undefined) return mine
  if (open.length === 1) return open[0] ?? null
  // The branch is the user's: it names a task only when that task alone started on it.
  const branch = await ctx.git.run(repo.root, ["branch", "--show-current"])
  const current = branch.code === 0 ? branch.stdout.trim() : ""
  const onBranch = open.filter((t) => current !== "" && t.branch === current)
  if (onBranch.length === 1) return onBranch[0] ?? null
  const claimed = await claimedByOthers(ctx, repo.id, key)
  const free = open.filter((t) => !claimed.has(t.slug))
  const pool = free.length > 0 ? free : open
  const working = pool.filter((t) => t.stage !== "shipped")
  return (
    [...(working.length > 0 ? working : pool)].sort(
      (a, b) => b.created - a.created || b.slug.localeCompare(a.slug),
    )[0] ?? null
  )
}

/**
 * The open task this command is about: an explicit slug (--task), else the one
 * the user's words name (a handoff names its plan folder), else the one this
 * session works on, else the task whose branch is checked out, else the newest
 * open task no other session is working on.
 */
export async function resolveTask(ctx: Ctx, repo: RepoRef, words = ""): Promise<Task | null> {
  const explicit = ctx.env.get("QUALITYLAYER_TASK")
  if (explicit !== undefined && explicit !== "") return loadTask(ctx, repo, explicit)
  const open = await openTasksIn(ctx, repo)
  if (open.length === 0) return null
  const said = words.toLowerCase()
  const named = open
    .filter((t) => said.includes(t.slug))
    .sort((a, b) => b.slug.length - a.slug.length)[0]
  if (named !== undefined) return named
  const key = sessionKey(ctx.env)
  // The session's own task is never swapped for another: `lostIdentity` says where it lives.
  const own = key === null ? null : boundSlug(ctx, repo.id, key)
  if (own !== null && (await openElsewhere(ctx, repo, own))) return null
  return pickOpenTaskByContext(ctx, repo, open, key)
}

/**
 * The open task this process is bound to, and only that: the one `QUALITYLAYER_TASK` names or the
 * one its own session works on. Unlike `resolveTask` it never guesses from the branch, the only
 * open task or the newest one, so a plain session is never counted as another task's work.
 */
export async function resolveBoundTask(ctx: Ctx, repo: RepoRef): Promise<Task | null> {
  const explicit = ctx.env.get("QUALITYLAYER_TASK")
  if (explicit !== undefined && explicit !== "") return loadTask(ctx, repo, explicit)
  const key = sessionKey(ctx.env)
  const bound = key !== null ? boundSlug(ctx, repo.id, key) : null
  if (bound === null) return null
  const task = await resolveTask(ctx, repo)
  return task?.slug === bound ? task : null
}
