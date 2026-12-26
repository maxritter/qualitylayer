// `check all --base`: the task's approved project checks run on an isolated copy of the commit the
// build started from, recorded as the base run. A check is red on the base when every test that
// fails now also failed there, matched by name (check-failures.ts): the task did not break it, so it
// is the person's to see and never holds Review. A test that fails now and not there is new, and
// output that names no test can excuse nothing. The agent's word is not that evidence; this run is.

import { spawnSync } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdir, symlink } from "node:fs/promises"
import { dirname, join } from "node:path"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { boundedLog } from "./bounded-log.ts"
import { failureWords } from "./check-failures.ts"
import {
  CHECK_LOCK_WAIT_MS,
  type CheckRecord,
  type CheckReply,
  type CheckResult,
  type CommandRunner,
  checkTimeoutMs,
  commandsFor,
  latestRuns,
  lockPath,
  notRunReason,
  readCheckRecords,
  recordsPath,
  shellRunner,
} from "./checks.ts"
import { linkIgnoredCheckWrappers } from "./checks-base-links.ts"
import { buildRevision } from "./gate/revision.ts"
import { buildBase } from "./git/base.ts"
import { excusedChecks } from "./red-checks.ts"
import type { Task } from "./task/store.ts"

/** A checkout of the base commit that is removed when the run is over. */
export type BaseCheckout = { dir: string; remove: () => Promise<void> }

/** Where the base checkouts live, one folder each, inside the task's runtime folder. */
const checkoutsIn = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "base-checkouts")

/** The null device, so the checkout runs no hook of the repository. */
const NO_HOOKS = `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`

/** The tail of git stderr (real error lines rather than leading progress noise). */
function stderrTail(stderr: string, maxChars = 400): string {
  const lines = stderr
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "")
  const joined = lines.join("\n")
  return joined.length > maxChars ? joined.slice(-maxChars) : joined
}

/** Take down one checkout of ours: git forgets it, then its folder goes. Nothing else is touched. */
async function takeDown(ctx: Ctx, task: Task, dir: string): Promise<void> {
  await ctx.git
    .run(task.repoRoot, ["-c", "core.longpaths=true", "worktree", "remove", "--force", dir])
    .catch(() => {})
  await ctx.fs.remove(dir)
}

/** A run that was killed leaves its checkout behind; the next start, holding the check lock, takes them down by path. */
async function sweepLeftovers(ctx: Ctx, task: Task): Promise<void> {
  const root = checkoutsIn(task)
  if (!(await ctx.fs.exists(root))) return
  for (const name of await ctx.fs.readdir(root)) await takeDown(ctx, task, join(root, name))
}

/**
 * A temporary git worktree of `commit` in a folder of its own, made without the repository's hooks.
 * Installed dependencies are not tracked, so the checkout's `node_modules` folders point at the
 * working checkout's.
 */
async function worktreeOf(
  ctx: Ctx,
  task: Task,
  commit: string,
  commands: readonly string[] = [],
): Promise<Result<BaseCheckout>> {
  await sweepLeftovers(ctx, task)
  const dir = join(checkoutsIn(task), randomUUID().slice(0, 8))
  await ctx.fs.mkdir(checkoutsIn(task))
  const added = await ctx.git.run(task.repoRoot, [
    "-c",
    NO_HOOKS,
    "-c",
    "core.longpaths=true",
    "worktree",
    "add",
    "--quiet",
    "--detach",
    dir,
    commit,
  ])
  if (added.code !== 0) {
    await takeDown(ctx, task, dir)
    return err({
      code: "open_failed",
      message: `the base commit ${commit.slice(0, 7)} could not be checked out: ${stderrTail(added.stderr)}`,
    })
  }
  try {
    const ignored = await ctx.git.run(task.repoRoot, [
      "ls-files",
      "--others",
      "--ignored",
      "--exclude-standard",
      "--directory",
    ])
    const useClone =
      process.platform === "darwin" && (await ctx.fs.exists(join(task.repoRoot, "pnpm-lock.yaml")))
    for (const entry of ignored.stdout.split("\n")) {
      const folder = entry.replace(/\/$/, "")
      if (!/(^|\/)node_modules$/.test(folder)) continue
      const source = join(task.repoRoot, folder)
      const target = join(dir, folder)
      await mkdir(dirname(target), { recursive: true })
      if (useClone) {
        const cloned = spawnSync("/bin/cp", ["-cR", source, target], { stdio: "ignore" })
        if (cloned.status === 0) continue
        await ctx.fs.remove(target).catch(() => {})
      }
      await symlink(source, target)
    }
    if (commands.length > 0) await linkIgnoredCheckWrappers(ctx, task.repoRoot, dir, commands)
  } catch (cause) {
    await takeDown(ctx, task, dir)
    return err({
      code: "open_failed",
      message: `the base checkout could not be prepared: ${cause instanceof Error ? cause.message : String(cause)}`,
    })
  }
  return ok({ dir, remove: () => takeDown(ctx, task, dir) })
}

/** What the base run says about each check that is red now, in a sentence per command. */
async function comparison(ctx: Ctx, task: Task): Promise<string> {
  const records = await readCheckRecords(ctx, task)
  const revision = await buildRevision(ctx, task).catch(() => null)
  const { standing, unfair } = await excusedChecks(ctx, task, records, revision)
  if (unfair.length > 0)
    return `Nothing is excused: ${unfair.join(", ")} changed since the base, and the base run borrowed this checkout's installed dependencies, so it proves nothing about them.`
  return latestRuns(records.filter((r) => r.scope === "all"))
    .filter((now) => now.revision === revision && !(now.ran && now.exit === 0 && !now.notRun))
    .map((now) => {
      const name = `\`${now.command}\``
      const found = standing.get(now)
      switch (found?.state) {
        case "on_base":
          return `${name} is red on the base too.`
        case "kept":
          return `${name} is kept red by the person.`
        case "new_failures":
          return `${name}: ${failureWords(found.names)}; the others also fail on the base. It stays open.`
        case "unmatched": {
          const baseRun = latestRuns(records.filter((r) => r.scope === "base")).find(
            (r) => r.command === now.command,
          )
          if (baseRun && (baseRun.notRun !== undefined || (baseRun.exit ?? 0) >= 126))
            return `${name} could not run on the base (${baseRun.notRun ?? `exit ${baseRun.exit}`}), so it is recorded as base not runnable and stays open. \`qualitylayer next\` asks the person now (including Keep it red and review it); no fix round is spent.`
          return `${name} is red on the base too, but its failing tests could not be matched by name (a lint, type or build check, or output with no test names), so it stays open. \`qualitylayer next\` asks the person now; no fix round is spent.`
        }
        default:
          return `${name} stays open: the base run did not fail the same way (it passed, ran out of time or did not run the command).`
      }
    })
    .join(" ")
}

/** One approved command run in the base checkout, with its bounded log: the result and the record. */
async function runOnBase(
  ctx: Ctx,
  command: string,
  dir: string,
  log: string,
  runner: CommandRunner,
): Promise<{ result: CheckResult; ms: number }> {
  await ctx.fs.writeFile(log, "")
  const timeoutMs = checkTimeoutMs(ctx)
  const ran = await runner(command, dir, timeoutMs, { output: boundedLog(ctx, log) })
  await ctx.fs.writeFile(log, ran.output)
  const notRun = await notRunReason(ctx, command, dir, ran)
  const exit = ran.timedOut ? null : notRun !== null && ran.exit === 0 ? 1 : ran.exit
  return {
    ms: ran.ms,
    result: {
      command,
      ran: true,
      exit,
      secs: Math.round(ran.ms / 100) / 10,
      log,
      passed: exit === 0,
      ...(ran.timedOut ? { timedOut: true as const, timeoutMs } : {}),
      ...(notRun !== null ? { notRun } : {}),
      ...(ran.leftRunning ? { leftRunning: ran.leftRunning } : {}),
    },
  }
}

/** Run the approved project checks on the base commit and record each result as a base run. */
export async function runBaseCheck(
  ctx: Ctx,
  task: Task,
  options: {
    runner?: CommandRunner
    checkout?: (ctx: Ctx, task: Task, commit: string) => Promise<Result<BaseCheckout>>
  } = {},
): Promise<Result<CheckReply>> {
  const found = await commandsFor(ctx, task, { kind: "all" })
  if (!found.ok) return found
  const commands = found.data.now.filter((command) => found.data.approved?.includes(command))
  if (commands.length === 0)
    return err({
      code: "bad_args",
      message: "the Plan names no approved `**Project checks:**` command to run on the base",
    })
  const base = await buildBase(ctx, task)
  if (base === null)
    return err({ code: "bad_args", message: "the task has no base commit to check out" })
  await ctx.fs.mkdir(task.runtimeDir)
  const id = randomUUID()
  return ctx.fs.withLock(
    lockPath(task),
    async () => {
      const made = await (options.checkout ?? worktreeOf)(ctx, task, base, commands)
      if (!made.ok) return made
      // Everything after the checkout exists is inside this try, so it is always taken down.
      try {
        const logs = join(task.runtimeDir, "checks")
        await ctx.fs.mkdir(logs)
        const records: CheckRecord[] = []
        const results: CheckResult[] = []
        for (const [i, command] of commands.entries()) {
          const log = join(logs, `${id}-base-${i + 1}.log`)
          const { result, ms } = await runOnBase(
            ctx,
            command,
            made.data.dir,
            log,
            options.runner ?? shellRunner,
          )
          results.push(result)
          records.push({
            scope: "base",
            check: id,
            command,
            exit: result.exit,
            revision: base,
            at: ctx.clock.now(),
            ran: true,
            ms,
            log,
            ...(result.timedOut ? { timedOut: true as const, timeoutMs: result.timeoutMs } : {}),
            ...(result.notRun !== undefined ? { notRun: result.notRun } : {}),
          })
        }
        await ctx.fs.withLock(`${recordsPath(task)}.lock`, async () => {
          const current = await readCheckRecords(ctx, task)
          await ctx.fs.atomicWrite(
            recordsPath(task),
            `${JSON.stringify([...current, ...records], null, 2)}\n`,
          )
        })
        return ok({
          scope: "base",
          revision: base.slice(0, 7),
          passed: results.every((r) => r.passed),
          results,
          message: `These ran on a copy of the task's base commit, not on this change. A check is red on the base when every test that fails now also failed there, matched by name; it then does not hold Review, and Review shows it as red on the base. ${await comparison(ctx, task)}`,
        })
      } finally {
        await made.data.remove().catch(() => {})
      }
    },
    {
      waitMs: Math.max(CHECK_LOCK_WAIT_MS, checkTimeoutMs(ctx) + 5 * 60_000),
      label: "check base",
    },
  )
}
