// Check execution helpers for deterministic 0-token verification.

import type { Ctx } from "../ctx.ts"
import { commandsFor } from "./checks-commands.ts"
import { notRunReason } from "./checks-messages.ts"
import { runCheck } from "./checks-run.ts"
import { type CommandRunner, shellRunner } from "./checks-runner.ts"
import type { LeftRunning } from "./left-running.ts"
import type { Task } from "./task/store.ts"

export type DeterministicCheckItem = {
  command: string
  passed: boolean
  exitCode: number | null
  elapsedMs: number
  output: string
  /** Set when an earlier pass still counts, so the command did not run and `elapsedMs` is 0. */
  reused?: string
  leftRunning?: LeftRunning
}

export type DeterministicCheckOptions = {
  includeChecks?: boolean
  commands?: string[]
  timeoutMs?: number
}

async function resolveCheckCommands(
  ctx: Ctx,
  task: Task | null,
  explicit?: string[],
): Promise<string[]> {
  if (explicit && explicit.length > 0) return explicit
  if (task === null) return []
  const fromPlan = await commandsFor(ctx, task, { kind: "all" }).catch(() => null)
  return fromPlan?.ok ? fromPlan.data.now : []
}

async function runSingleCheck(
  ctx: Ctx,
  repoRoot: string,
  command: string,
  timeoutMs: number,
): Promise<DeterministicCheckItem> {
  const trimmed = command.trim()
  if (trimmed === "") {
    return { command, passed: false, exitCode: null, elapsedMs: 0, output: "empty command" }
  }
  const ran = await shellRunner(trimmed, repoRoot, timeoutMs)
  const notRun = await notRunReason(ctx, trimmed, repoRoot, ran)
  const exitCode = ran.timedOut ? null : notRun !== null && ran.exit === 0 ? 1 : ran.exit
  const trimmedOut = ran.output.trim()
  const combined =
    notRun !== null && !trimmedOut.includes(notRun)
      ? [trimmedOut, notRun].filter(Boolean).join("\n")
      : trimmedOut
  return {
    command,
    passed: exitCode === 0 && !ran.timedOut && notRun === null,
    exitCode,
    elapsedMs: Math.round(ran.ms),
    output: combined.slice(-2000),
    ...(ran.leftRunning ? { leftRunning: ran.leftRunning } : {}),
  }
}

async function tailOf(ctx: Ctx, log: string | null): Promise<string> {
  if (log === null) return ""
  const text = await ctx.fs.readFile(log).catch(() => "")
  return text.trim().slice(-2000)
}

async function hasApprovedTaskChecks(ctx: Ctx, task: Task): Promise<boolean> {
  const found = await commandsFor(ctx, task, { kind: "all" })
  if (!found.ok || found.data.approved === null || found.data.now.length === 0) return false
  const approved = found.data.approved
  return found.data.now.every((c) => approved.includes(c))
}

/** Approved task commands run through the recorded check, so `verify judge` finds its receipt. */
async function runRecordedChecks(
  ctx: Ctx,
  task: Task | null,
  options: DeterministicCheckOptions,
): Promise<DeterministicCheckItem[] | null> {
  const eligible =
    task !== null &&
    !options.commands &&
    options.includeChecks !== false &&
    (task.stage === "implement" || task.stage === "verify")
  if (!eligible || !(await hasApprovedTaskChecks(ctx, task))) return null
  const limit = options.timeoutMs
  const runner: CommandRunner =
    limit === undefined
      ? shellRunner
      : (command, cwd, _t, stream) => shellRunner(command, cwd, limit, stream)
  const ran = await runCheck(ctx, task, { kind: "all" }, runner, { skipScans: true })
  if (!ran.ok) return null
  return Promise.all(
    ran.data.results.map(async (r) => ({
      command: r.command,
      passed: r.passed,
      exitCode: r.exit,
      elapsedMs: Math.round(r.secs * 1000),
      output: r.log === null ? (r.notRun ?? "") : await tailOf(ctx, r.log),
      ...(r.reused
        ? { reused: "passed earlier; nothing changed since, so it did not run again" }
        : {}),
      ...(r.leftRunning ? { leftRunning: r.leftRunning } : {}),
    })),
  )
}

export async function runDeterministicChecks(
  ctx: Ctx,
  repoRoot: string,
  task: Task | null,
  options: DeterministicCheckOptions,
  timeoutMs: number,
): Promise<DeterministicCheckItem[]> {
  if (options.includeChecks === false) return []
  const recorded = await runRecordedChecks(ctx, task, options)
  if (recorded !== null) return recorded
  const checkCommands = await resolveCheckCommands(ctx, task, options.commands)
  const items: DeterministicCheckItem[] = []
  for (const command of checkCommands) {
    items.push(await runSingleCheck(ctx, repoRoot, command, timeoutMs))
  }
  return items
}
