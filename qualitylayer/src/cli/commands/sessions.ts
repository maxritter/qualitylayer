// `qualitylayer sessions`: the agent sessions on this computer, as Settings › Sessions lists them,
// and what may be done with one. Reading needs nothing, and an agent may stop or resume a session it
// started itself. All else is the person's: it takes their words, read in that agent's own record.

import { AGENT_NAMES } from "../../core/agents/ids.ts"
import { readLedger } from "../../core/board/store.ts"
import { ownValue } from "../../core/own-value.ts"
import { resolveRepo } from "../../core/paths.ts"
import { type Subject, taskNames } from "../../core/run/asked-about.ts"
import type { RunRecord } from "../../core/run/contracts.ts"
import { listedRun } from "../../core/run/listed-run.ts"
import { type PersonAsked, personAsked, type Wish } from "../../core/run/person-asked.ts"
import { listRuns, readRun } from "../../core/run/registry.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { wordsId } from "../../core/run/session-words.ts"
import type { StopOutcome } from "../../core/run/sessions-view.ts"
import { answersTo } from "../../core/task/session-commands.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { describeRun } from "../../server/agent-sessions.ts"
import { askServer } from "./local-server.ts"
import { listSessions, resumable } from "./sessions-list.ts"
import { strictArgs } from "./shared.ts"

const ASKED = `--asked "<the person's words>"`
export const SESSIONS_USAGE: Record<string, string> = {
  list: "qualitylayer sessions list [--all]",
  stop: `qualitylayer sessions stop <id> [${ASKED}] | --idle ${ASKED}   (one you started yourself needs no words)`,
  resume: `qualitylayer sessions resume <id> [${ASKED}]   (one you started yourself needs no words)`,
  set: `qualitylayer sessions set <id> [--model <id>] [--effort <level>] ${ASKED}`,
  send: `qualitylayer sessions send <id> --asked "<the person's words, sent as they are>"`,
}

export const sessionsSubUsage = (sub: string | undefined): string | null =>
  ownValue(SESSIONS_USAGE, sub) ?? null

const bad = (message: string): Result<never> => err({ code: "bad_args", message })
const usage = (sub: string) => bad(`usage: ${SESSIONS_USAGE[sub]}`)

const isShell = (run: RunRecord) => run.purpose.kind === "terminal" && run.purpose.shell === true

/** One session by its id, or by the start of it when only one begins so; `refuses` says why not it. */
function sessionNamed(
  ctx: Ctx,
  id: string,
  refuses: (run: RunRecord) => string | null = () => null,
): Result<RunRecord> {
  const found = listRuns(ctx.home).filter(
    (run) => (id.length >= 6 ? run.id.startsWith(id) : run.id === id) && !isShell(run),
  )
  const [only] = found
  if (only === undefined)
    return bad(`No session is called ${id}. \`qualitylayer sessions list --all\` shows them.`)
  if (found.length > 1) return bad(`Several sessions begin with ${id}: use the whole id.`)
  const refusal = refuses(only)
  return refusal === null ? ok(only) : bad(refusal)
}

async function list(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SESSIONS_USAGE.list as string, { switches: ["all"], max: 0 })
  return parsed.ok ? listSessions(ctx, parsed.data.on("all")) : parsed
}

/** The session as the person may name it, among the others that run or could go on. */
async function aboutSession(ctx: Ctx, run: RunRecord): Promise<Subject> {
  const names = async (each: RunRecord): Promise<string[]> => {
    const { task, taskId } = await describeRun(ctx)(each)
    const [repoId = "", slug = ""] = (taskId ?? "").split("~")
    return [
      ...(taskId === null ? [task] : taskNames({ repoId, slug, title: task })),
      each.id.slice(0, 8),
      each.id,
      ...(each.agent === "other" ? [] : [AGENT_NAMES[each.agent]]),
    ]
  }
  const same = listedRun(run) ? listedRun : (each: RunRecord) => resumable(ctx, each)
  return {
    task: (await describeRun(ctx)(run)).taskId,
    names: await names(run),
    others: async () => {
      const others = listRuns(ctx.home).filter(
        (each) => each.id !== run.id && !isShell(each) && same(each),
      )
      return { names: (await Promise.all(others.map(names))).flat(), several: others.length > 0 }
    },
  }
}

/** When the Board was last told to start the card this session works for, and that card. */
async function boardStart(ctx: Ctx, run: RunRecord): Promise<{ card: string; at: number } | null> {
  const cwd = run.sourceCheckout ?? run.cwd
  const repo = await resolveRepo({ ...ctx, env: { ...ctx.env, cwd: () => cwd } })
  if (!repo.ok) return null
  const { claims, activity } = await readLedger(ctx, repo.data)
  const card = Object.keys(claims).find((id) => claims[id]?.run === run.id)
  const began = Date.parse(run.startedAt)
  const told = activity.find(
    (each) => each.card === card && each.at <= began && /^(?:Scheduled|Retried) /.test(each.text),
  )
  return card && told ? { card, at: told.at } : null
}

/** The Board and the chat write down the same command a moment apart. */
const SAME_MOMENT_MS = 60_000

/**
 * The session that asks, when its own `build start` or `board start` opened this one: its chat record
 * says so. Null for every other, and where that record cannot tell.
 */
async function starterOf(ctx: Ctx, run: RunRecord): Promise<PersonAsked["by"]> {
  const caller = sessionCaller(ctx)
  if (!caller.ok || caller.data === null) return null
  const builds = await answersTo(ctx, caller.data, {
    asks: /\bbuild start\b/,
    says: new RegExp(run.id),
  })
  if (builds.length > 0) return caller.data
  const told = await boardStart(ctx, run)
  if (!told) return null
  const starts = await answersTo(ctx, caller.data, { asks: /\bboard start\b/, says: /scheduled/i })
  const own = new RegExp(`\\b${told.card}(?!\\d)`)
  return starts.some(
    ({ command, at }) => own.test(command) && Math.abs(at - told.at) < SAME_MOMENT_MS,
  )
    ? caller.data
    : null
}

const command = (ctx: Ctx, action: string, body: object) =>
  askServer(ctx, `/api/agent-sessions/command/${action}`, body)

/** What an agent may do by itself with a session it started. */
const ENDS_OR_GOES_ON = new Set(["stop", "resume"])

/** One action on one session, once the person's wish is proven. */
async function act(
  ctx: Ctx,
  action: string,
  run: RunRecord,
  wish: Pick<Wish, "quote" | "what" | "passedOn">,
  more: (asking: PersonAsked) => object = () => ({}),
) {
  const own = ENDS_OR_GOES_ON.has(action) ? await starterOf(ctx, run) : null
  const about = await aboutSession(ctx, run)
  const asking = own
    ? ok<PersonAsked>({ by: own, at: ctx.clock.now() })
    : await personAsked(ctx, { ...wish, about, began: Date.parse(run.startedAt) })
  if (!asking.ok) return asking
  return command(ctx, action, {
    run: run.id,
    generation: run.generation,
    by: asking.data.by ?? undefined,
    ...more(asking.data),
  })
}

async function stopIdle(ctx: Ctx, quote: string | undefined): Promise<Result<unknown>> {
  const asking = await personAsked(ctx, { quote, what: "stops agent sessions" })
  if (!asking.ok) return asking
  const done = await command(ctx, "stop-idle", { by: asking.data.by ?? undefined })
  if (!done.ok) return done
  const outcomes = (done.data.stopped ?? []) as StopOutcome[]
  const kept = outcomes.filter((outcome) => !outcome.stopped)
  return ok({
    stopped: outcomes.filter((outcome) => outcome.stopped).map((outcome) => outcome.run),
    ...(kept.length > 0
      ? { notStopped: kept.map(({ run, reason }) => ({ id: run, reason })) }
      : {}),
    ...(outcomes.length === 0 ? { message: "No session was idle." } : {}),
  })
}

async function stopOne(ctx: Ctx, id: string, quote: string | undefined): Promise<Result<unknown>> {
  const found = sessionNamed(ctx, id)
  if (!found.ok) return found
  const run = found.data
  if (run.status === "stopped" || run.status === "failed")
    return ok({ id: run.id, stopped: true, message: "This session had already stopped." })
  const done = await act(ctx, "stop", run, { quote, what: "stops an agent session" })
  if (!done.ok) return done
  return ok({
    id: run.id,
    stopped: true,
    ...(resumable(ctx, readRun(ctx.home, run.id) ?? run)
      ? {
          message: "Its conversation is kept.",
          then_do: `qualitylayer sessions resume ${run.id} ${ASKED}`,
        }
      : {}),
  })
}

async function stop(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SESSIONS_USAGE.stop as string, {
    values: ["asked"],
    switches: ["idle"],
  })
  if (!parsed.ok) return parsed
  const { words, values, on } = parsed.data
  if (on("idle") === words.length > 0) return usage("stop")
  return on("idle") ? stopIdle(ctx, values.asked) : stopOne(ctx, words[0] ?? "", values.asked)
}

function cannotResume(ctx: Ctx, run: RunRecord): string | null {
  if (resumable(ctx, run)) return null
  return listedRun(run)
    ? "This session is running."
    : "This session cannot be resumed: QualityLayer knows no conversation of it."
}

async function resume(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SESSIONS_USAGE.resume as string, { values: ["asked"] })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  if (!words[0]) return usage("resume")
  const found = sessionNamed(ctx, words[0], (run) => cannotResume(ctx, run))
  if (!found.ok) return found
  const wish = { quote: values.asked, what: "resumes a stopped session" }
  const done = await act(ctx, "resume", found.data, wish)
  return done.ok ? ok({ id: found.data.id, status: done.data.status }) : done
}

const WAITS: Record<string, string> = {
  turn: "its turn to end",
  subagents: "its subagents to finish",
  record: "its conversation to be read",
}

async function set(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SESSIONS_USAGE.set as string, {
    values: ["model", "effort", "asked"],
  })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const { asked: quote, ...chosen } = values
  if (!words[0] || Object.keys(chosen).length === 0) return usage("set")
  const found = sessionNamed(ctx, words[0], (run) =>
    run.status === "running"
      ? null
      : `This session is ${run.status}. Resume it first: its model is set while it is up.`,
  )
  if (!found.ok) return found
  const wish = { quote, what: "changes a session's model or effort" }
  const done = await act(ctx, "set", found.data, wish, () => chosen)
  if (!done.ok) return done
  const { applied, waitsFor } = done.data
  return ok({
    id: found.data.id,
    ...chosen,
    applied,
    ...(applied
      ? {}
      : { message: `The change waits for ${WAITS[String(waitsFor)] ?? "its turn to end"}.` }),
  })
}

const SENT: Record<string, string> = {
  delivered: "The session has the person's words.",
  queued:
    "The session is busy. It gets the person's words when its turn ends; stopping it first drops them.",
  unconfirmed:
    "The words were typed into the session, but it did not confirm them. Look at it in the App before you send them again.",
  dropped: "The session was started again before it could take the words, so they were not sent.",
}

async function send(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, SESSIONS_USAGE.send as string, { values: ["asked"] })
  if (!parsed.ok) return parsed
  const quote = parsed.data.values.asked?.trim()
  const [id] = parsed.data.words
  if (!id || !quote) return usage("send")
  const found = sessionNamed(ctx, id)
  if (!found.ok) return found
  const wish = { quote, what: "writes to another session", passedOn: true }
  const done = await act(ctx, "send", found.data, wish, ({ by, at }) => ({
    words: quote,
    id: wordsId(by?.session ?? "", at, quote),
  }))
  if (!done.ok) return done
  const state = String(done.data.state)
  return ok({ id: found.data.id, state, sent: quote, message: SENT[state] })
}

const SUBS: Record<string, (ctx: Ctx, args: string[]) => Promise<Result<unknown>>> = {
  list,
  stop,
  resume,
  set,
  send,
}

export async function sessionsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub = "", ...rest] = args
  const run = Object.hasOwn(SUBS, sub) ? SUBS[sub] : undefined
  return run ? run(ctx, rest) : bad(`usage: ${Object.values(SESSIONS_USAGE).join(" · ")}`)
}
