// `POST /api/agent-sessions/command/<action>`: what `qualitylayer sessions` asks of this server. It
// takes this computer's key and nothing else; a paired browser uses the run controls. The command
// line has checked who asks and that the person wants it (core/run/session-caller.ts). Here the
// request is held to one session, in the generation it was asked about, never the one asking.

import { validModelId } from "../core/agents/ids.ts"
import { ownValue } from "../core/own-value.ts"
import type { RunRecord } from "../core/run/contracts.ts"
import { controlRun } from "../core/run/control.ts"
import { readRun } from "../core/run/registry.ts"
import { sendWords, waitingWords, wordsProblem } from "../core/run/session-words.ts"
import { stopIdleNow } from "../core/run/sessions-view.ts"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import { type GuardConfig, hasKeyHeader } from "./guard.ts"
import { body, json } from "./http-result.ts"
import type { RunAttachments } from "./runs.ts"

export type SessionCommandBody = {
  run?: unknown
  generation?: unknown
  /** The agent session that asks; absent when a person does at their own terminal. */
  by?: unknown
  model?: unknown
  effort?: unknown
  words?: unknown
  id?: unknown
}
type Deps = { ctx: Ctx; runs: RunAttachments }
type Action = (deps: Deps, run: RunRecord, input: SessionCommandBody) => Promise<Result<unknown>>

const FIELDS: Record<string, readonly string[]> = {
  stop: ["run", "generation", "by"],
  "stop-idle": ["by"],
  resume: ["run", "generation", "by"],
  set: ["run", "generation", "by", "model", "effort"],
  send: ["run", "generation", "by", "words", "id"],
}

const bad = (message: string): Result<never> => err({ code: "bad_args", message })

const text = (value: unknown): value is string => typeof value === "string" && value !== ""

const stop: Action = async ({ ctx }, run) => {
  const stopped = await controlRun(ctx, run, { action: "stop", generation: run.generation })
  return ok({ run: run.id, status: stopped.status })
}

const resume: Action = async ({ runs }, run) => {
  if (run.status !== "stopped" && run.status !== "failed")
    return bad(`This session is ${run.status}; only a stopped one resumes.`)
  const resumed = await runs.resumeByCommand(run)
  return ok({ run: run.id, generation: resumed.generation, status: resumed.status })
}

function settingsProblem(run: RunRecord, { model, effort }: SessionCommandBody): string | null {
  if (model === undefined && effort === undefined) return "Name a model or an effort."
  if (model !== undefined && (run.agent === "other" || !validModelId(run.agent, model)))
    return `Invalid model for ${run.agent}`
  return effort !== undefined && !text(effort) ? "Invalid effort" : null
}

const set: Action = async ({ ctx, runs }, run, input) => {
  const problem = settingsProblem(run, input)
  if (problem) return bad(problem)
  if ((await waitingWords(ctx, run)) > 0)
    return bad("Words of the person still wait for this session. Change it once they are in.")
  const settings = {
    ...(text(input.model) ? { model: input.model } : {}),
    ...(text(input.effort) ? { effort: input.effort } : {}),
  }
  const changed = await runs.configureByCommand(run, settings)
  const waits = changed.pendingSettings
  const failure = waits?.error ?? (changed.status === "failed" ? changed.error : undefined)
  if (failure) return bad(failure)
  return ok({
    run: run.id,
    generation: changed.generation,
    applied: waits === undefined,
    ...(waits?.waiting ? { waitsFor: waits.waiting } : {}),
  })
}

/** Why this session cannot take words now, or null. */
function cannotTake(run: RunRecord): string | null {
  if (run.status !== "running") return `This session is ${run.status}; resume it first.`
  if (run.agent === "other")
    return "QualityLayer cannot tell when this agent's turn ends; type to it in the App."
  if (!run.nativeSession) return "This session is still starting. Send it in a moment."
  return run.pendingSettings && !run.pendingSettings.error
    ? "A model or effort change waits for this session's turn to end. Send it after that."
    : null
}

const send: Action = async ({ ctx }, run, { words, id }) => {
  if (!text(words) || typeof id !== "string" || !/^[a-f0-9]{32}$/.test(id))
    return bad("Name the person's words.")
  const problem = wordsProblem(words) ?? cannotTake(run)
  if (problem) return bad(problem)
  return ok({ run: run.id, state: await sendWords(ctx, run, { id, words }) })
}

const ACTIONS: Record<string, Action> = { stop, resume, set, send }

function isAsking(run: RunRecord, by: unknown): boolean {
  const caller = (by ?? {}) as { run?: unknown; session?: unknown }
  return (
    caller.run === run.id ||
    (run.nativeSession !== undefined && caller.session === run.nativeSession)
  )
}

/** The session asked about, still in the generation it was asked about. */
function sessionOf(ctx: Ctx, input: SessionCommandBody): Result<RunRecord> {
  const run = text(input.run) ? readRun(ctx.home, input.run) : null
  if (!run || (run.purpose.kind === "terminal" && run.purpose.shell))
    return bad("No such agent session.")
  return input.generation === run.generation
    ? ok(run)
    : bad("This session has been started again since. Look at `sessions list` and ask again.")
}

async function perform(deps: Deps, action: string, input: SessionCommandBody) {
  const fields = ownValue(FIELDS, action)
  if (!fields || Object.keys(input).some((key) => !fields.includes(key)))
    return bad("Unknown session command.")
  if (action === "stop-idle") {
    // The session that asks is in the middle of its turn, so it is never idle.
    return ok({ stopped: await stopIdleNow(deps.ctx) })
  }
  const named = sessionOf(deps.ctx, input)
  if (!named.ok) return named
  const run = named.data
  // Its own settings may change; it cannot stop, resume or type into itself.
  if (action !== "set" && isAsking(run, input.by))
    return bad("This is the session that asks. It cannot stop, resume or write to itself.")
  return (ACTIONS[action] as Action)(deps, run, input)
}

export async function sessionsCommandRoute(
  deps: Deps,
  request: Request,
  guard: GuardConfig,
): Promise<Response | null> {
  const action = /^\/api\/agent-sessions\/command\/([a-z-]+)$/.exec(new URL(request.url).pathname)
  if (!action || request.method !== "POST") return null
  if (!hasKeyHeader(request, guard))
    return json(err({ code: "not_owner", message: "Only this computer's command line asks here." }))
  try {
    return json(await perform(deps, action[1] as string, await body(request)))
  } catch (cause) {
    return json(bad(cause instanceof Error ? cause.message : "The session could not be reached."))
  }
}
