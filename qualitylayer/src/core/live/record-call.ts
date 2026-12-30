// Recording CLI calls, step ownership, and refusal streaks into the live directory.

import { join } from "node:path"
import type { Ctx, HarnessError, Result } from "../../ctx.ts"
import { sessionVariables } from "../agents/detect.ts"
import { NATIVE_AGENTS } from "../agents/ids.ts"
import { resolveRepo } from "../paths.ts"
import { armStepOwner } from "../run/stop-guard.ts"
import { pidAlive } from "../self.ts"
import { isArchived } from "../task/archive.ts"
import { keyOf, sessionKey } from "../task/binding.ts"
import { resolveTask } from "../task/store.ts"
import { ownAgentProcess } from "./process-probe.ts"
import {
  boundTask,
  type CliRow,
  type ErrorRow,
  liveDir,
  type OwnerRow,
  type ProcessRow,
} from "./record.ts"
import { ownsWorkflowStep } from "./record-owner.ts"
import { cut } from "./tool-words.ts"
import { ownTranscript, transcriptOf } from "./transcript.ts"

async function readJson<T>(ctx: Ctx, path: string): Promise<T | null> {
  try {
    return JSON.parse(await ctx.fs.readFile(path)) as T
  } catch {
    return null
  }
}

const write = (ctx: Ctx, path: string, value: unknown) =>
  ctx.fs.atomicWrite(path, `${JSON.stringify(value)}\n`)

/** The variable holding the session id of the agent running a command, else Claude Code's. */
const sessionOf = (ctx: Ctx, agent: string | null): string | undefined => {
  const named = NATIVE_AGENTS.find((id) => id === agent)
  if (named === undefined) return ctx.env.get("CLAUDE_CODE_SESSION_ID")
  for (const variable of sessionVariables(named)) {
    const value = ctx.env.get(variable)
    if (value) return value
  }
  return undefined
}

/** Every CLI call identifies its current client, replacing old shell and resumed-process records. */
async function noteProcess(ctx: Ctx, dir: string, now: number, pid: number | null): Promise<void> {
  const known = await readJson<ProcessRow>(ctx, join(dir, "process.json"))
  if (pid === null) return
  if (known !== null && known.pid === pid && pidAlive(known.pid)) {
    const sessionId = sessionOf(ctx, known.agent)
    const transcript = ownTranscript(ctx, known.transcript)
    if ((!known.sessionId && sessionId) || known.transcript !== transcript) {
      await write(ctx, join(dir, "process.json"), {
        ...known,
        transcript,
        sessionId: known.sessionId || sessionId || null,
      })
    }
    return
  }
  const found = await transcriptOf(ctx)
  await ctx.fs.mkdir(dir)
  await write(ctx, join(dir, "process.json"), {
    pid,
    agent: found?.agent ?? known?.agent ?? null,
    transcript: ownTranscript(ctx, found?.path) ?? ownTranscript(ctx, known?.transcript),
    at: now,
    sessionId:
      found === null
        ? (known?.sessionId ?? null)
        : (sessionOf(ctx, found.agent) ?? known?.sessionId ?? null),
  } satisfies ProcessRow)
}

/** QualityLayer's own refusals, which the agent is expected to fix: a second one in a row needs the person. */
const REFUSALS = new Set<HarnessError["code"]>([
  "validation_failed",
  "illegal_transition",
  "state_mismatch",
  "wrong_checkout",
])

/** What a refusal is called on the pill: "Plan refused", "Verify refused", "Step refused". */
function refusalLead(command: string, args: string[]): string {
  const target = args[1] ?? ""
  if (command === "gate" && args[0] === "open") {
    if (/plan/i.test(target)) return "Plan refused"
    if (target === "final") return "Verify refused"
  }
  if (command === "check") return "A check was refused"
  return `${command.charAt(0).toUpperCase()}${command.slice(1)} refused`
}

/** The first thing a refusal names, short. */
function refusalWords(error: HarnessError): string {
  if (error.code === "validation_failed" && error.errors.length > 0) {
    return cut(
      (error.errors.find((e) => e.severity === "error") ?? error.errors[0])?.message ?? "",
      80,
    )
  }
  return cut(error.message, 80)
}

/** How many errors a refusal names; a warning is not one, and a refusal without a list names one. */
function refusalErrors(error: HarnessError): number {
  return error.code === "validation_failed"
    ? Math.max(1, error.errors.filter((e) => e.severity === "error").length)
    : 1
}

/** A word of the command line names the call only when it is a plain token, never free text. */
const plainToken = (word: string | undefined): string | null =>
  word !== undefined && /^[A-Za-z0-9._/-]{1,24}$/.test(word) && !word.startsWith("-") ? word : null

/**
 * The task a call belongs to. A session with an id is on the task it is bound to and on no other: an
 * approval releases it while its `gate wait` still runs, and the task left open is another agent's.
 */
async function resolveCallRuntimeDir(ctx: Ctx, key: string | null): Promise<string | null> {
  const bound = await boundTask(ctx, key)
  if (bound !== null) return bound.runtimeDir
  if (sessionKey(ctx.env) !== null) return null
  const repo = await resolveRepo(ctx)
  if (!repo.ok) return null
  const task = await resolveTask(ctx, repo.data)
  if (task === null || (await isArchived(ctx, task))) return null
  return task.runtimeDir
}

async function updateRefusalState(
  ctx: Ctx,
  details: {
    dir: string
    now: number
    base: string
    command: string
    args: string[]
    result: Result<unknown>
  },
): Promise<void> {
  const { dir, now, base, command, args, result } = details
  const errorsPath = join(dir, "errors.json")
  if (!result.ok && REFUSALS.has(result.error.code)) {
    const target = plainToken(args[1])
    const kind = `${base}${target !== null ? ` ${target}` : ""}:${result.error.code}`
    const before = await readJson<ErrorRow>(ctx, errorsPath)
    const again = before !== null && before.kind === kind
    await write(ctx, errorsPath, {
      kind,
      lead: refusalLead(command, args),
      words: refusalWords(result.error),
      count: again ? before.count + 1 : 1,
      errors: refusalErrors(result.error),
      at: now,
      since: again ? before.since : now,
    } satisfies ErrorRow)
    return
  }
  if (!result.ok) return
  // The same command going through settles its refusal.
  const before = await readJson<ErrorRow>(ctx, errorsPath)
  if (
    before !== null &&
    (before.kind.startsWith(`${base} `) || before.kind.startsWith(`${base}:`))
  ) {
    await ctx.fs.remove(errorsPath)
  }
}

/**
 * A `qualitylayer` call for the open task: it keeps the task alive, a workflow call makes its
 * session the step's owner, and a refusal of QualityLayer's own is counted, so a second one of the
 * same kind in a row goes to the person. Never throws.
 */
export async function recordCall(
  ctx: Ctx,
  command: string,
  args: string[],
  result: Result<unknown>,
  pidOf: () => number | null = ownAgentProcess,
): Promise<void> {
  try {
    const pid = pidOf()
    const key = sessionKey(ctx.env) ?? (pid !== null ? keyOf(`process:${pid}`) : null)
    const runtimeDir = await resolveCallRuntimeDir(ctx, key)
    if (runtimeDir === null) return
    const dir = liveDir(runtimeDir)
    await ctx.fs.mkdir(dir)
    const now = ctx.clock.now()
    const base = [command, plainToken(args[0])].filter((w) => w !== null).join(" ")
    await write(ctx, join(dir, "cli.json"), { at: now, command: base } satisfies CliRow)
    if (key !== null) {
      if (await ownsWorkflowStep(ctx, { key, pid, command, args, ok: result.ok, runtimeDir }))
        await write(ctx, join(dir, "owner.json"), { key, at: now } satisfies OwnerRow)
      await armStepOwner(ctx, runtimeDir, key)
    }
    // Without the hooks installed, the call still names the agent's process and its transcript.
    if (key !== null) await noteProcess(ctx, join(dir, key), now, pid)
    await updateRefusalState(ctx, { dir, now, base, command, args, result })
  } catch {
    // A sign of life is never worth a failed command.
  }
}
