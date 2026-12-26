import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readGate } from "../gate/gate.ts"
import { realGit } from "../git-program.ts"
import { type RepoRef, repoIdFrom } from "../paths.ts"
import { canonicalPath } from "../platform.ts"
import { isArchived } from "../task/archive.ts"
import { boundSlug, keyOf, outsideAgentSession, sessionKey } from "../task/binding.ts"
import { isTerminal, listTasks, readSession, type Session, type Task } from "../task/store.ts"
import { awaitingBuildStart } from "./manager.ts"

/** A task nobody touched for a day stops taking a line, unless it waits for the user. */
const LIVE_MS = 24 * 60 * 60_000
const UNSETTLED_MS = 5_000

/** How long a status read waits for git: a large repository or a cold disk takes seconds. */
export const GIT_WAIT_MS = 10_000

/** Git gave no answer in time, which says nothing about the folder or its task. */
export class GitSilent extends Error {
  constructor(waitMs: number) {
    super(`Git did not answer within ${waitMs / 1000} seconds.`)
  }
}

/** Git's answer in `cwd`, or null when it has none. Throws `GitSilent` after `waitMs`. */
function git(cwd: string, args: string[], waitMs: number): string | null {
  const searchPath = (process.env.PATH ?? (process.platform === "win32" ? "" : "/usr/bin:/bin"))
    .split(delimiter)
    .map((entry) => (process.platform === "win32" ? entry.replace(/^"(.*)"$/, "$1") : entry))
    .filter(isAbsolute)
    .join(delimiter)
  const executable = Bun.which("git", { PATH: searchPath, cwd: dirname(process.execPath) })
  if (!executable || !isAbsolute(executable)) return null
  const run = spawnSync(realGit(executable), ["-C", cwd, "--no-optional-locks", ...args], {
    encoding: "utf8",
    timeout: waitMs,
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  })
  if ((run.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT")
    throw new GitSilent(waitMs)
  return run.status === 0 ? run.stdout.trim() : null
}

/** The checkout at `cwd`, from one git call; its branch is read from HEAD itself. */
export type Checkout = { repo: RepoRef; branch: string | null }

export function probeCheckout(cwd: string, waitMs = GIT_WAIT_MS): Checkout | null {
  const out = git(cwd, ["rev-parse", "--show-toplevel", "--git-common-dir", "--git-dir"], waitMs)
  if (out === null) return null
  const [top, common, own] = out.split("\n")
  if (top === undefined || common === undefined || own === undefined) return null
  // The same resolution as resolveRepo, so the repository id matches the CLI's.
  const commonDir = canonicalPath(isAbsolute(common) ? resolve(common) : resolve(cwd, common))
  const gitDir = isAbsolute(own) ? own : resolve(cwd, own)
  let branch: string | null = null
  try {
    const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim()
    branch = head.startsWith("ref: ")
      ? head.slice(5).replace(/^refs\/heads\//, "")
      : head.slice(0, 7) || null
  } catch {
    branch = null
  }
  return {
    repo: { root: canonicalPath(resolve(top)), id: repoIdFrom(commonDir), commonDir },
    branch,
  }
}

/** What the user has to do for the task, if anything. */
export type Attention =
  | { kind: "review"; doc: string }
  | { kind: "final" }
  /** The Plan is approved: the user starts Implement in a fresh session. */
  | { kind: "implement" }
  /** Decided in the App after the agent stopped waiting: the agent needs a nudge. */
  | { kind: "continue" }

export async function attentionFor(ctx: Ctx, task: Task): Promise<Attention | null> {
  const gate = await readGate(ctx, task)
  if (gate !== null && gate.settled !== true) {
    if (gate.decision === "pending") {
      if (gate.target === "final") return { kind: "final" }
      return { kind: "review", doc: gate.target }
    }
    // A waiting agent settles a decision within a poll; one still unsettled after
    // a few seconds was made after the agent stopped waiting.
    if (ctx.clock.now() - (gate.decided ?? gate.opened) > UNSETTLED_MS) return { kind: "continue" }
  }
  // Approved, and no build started yet: the user's next move is the Implement prompt.
  if (await awaitingBuildStart(ctx, task)) {
    return { kind: "implement" }
  }
  return null
}

/**
 * The task this session works on, or null when none is live: no open task, or one nobody touched
 * for a day that does not wait for the user and whose branch is not checked out. A session known
 * by its id sees only its own open, unarchived task: never another session's.
 * With `boundOnly` (the mod, which names its session) only the task the session is bound to: a
 * session that never ran QualityLayer sees none, whatever the branch.
 */
export async function liveTaskFor(
  ctx: Ctx,
  checkout: Checkout,
  sessionId: string,
  options: { boundOnly?: boolean } = {},
): Promise<{
  task: Task
  tasks: Task[]
  attention: Attention | null
  session: Session | null
} | null> {
  const { repo, branch } = checkout
  const tasks: Task[] = []
  for (const task of await listTasks(ctx, repo)) {
    if (!isTerminal(task.stage) && !(await isArchived(ctx, task))) tasks.push(task)
  }
  if (tasks.length === 0) return null
  const key = sessionId !== "" ? keyOf(sessionId) : sessionKey(ctx.env)
  const bound = key !== null ? boundSlug(ctx, repo.id, key) : null
  // A branch names a task only when that task alone started on it.
  const onBranch = tasks.filter((t) => branch !== null && t.branch === branch)
  const branchTask = onBranch.length === 1 ? onBranch[0] : undefined
  // An agent's session has no branch or newest-task fallback. A person's own terminal keeps those
  // choices, also when it numbers its windows.
  const named = () => sessionId !== "" || (key !== null && !outsideAgentSession(ctx))
  const task =
    tasks.find((t) => t.slug === bound) ??
    (options.boundOnly === true || named()
      ? undefined
      : (branchTask ??
        [...tasks].sort((a, b) => b.created - a.created || b.slug.localeCompare(a.slug))[0]))
  if (task === undefined) return null

  const attention = await attentionFor(ctx, task)
  const session = await readSession(ctx, task)
  const touched = session?.heartbeat ?? task.created
  const checkedOut = branchTask !== undefined && branchTask.slug === task.slug
  if (attention === null && !checkedOut && ctx.clock.now() - touched > LIVE_MS) return null
  return { task, tasks, attention, session }
}
