// Background activity, limit and refusal readers for a task's live directory.

import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { wakesOf } from "../agents/wakes.ts"
import { ownRecordPath } from "../conversation/locate.ts"
import { keyOf } from "../task/binding.ts"
import type { Task } from "../task/store.ts"
import {
  codexGoalActive,
  opencodeOpenWork,
  readBackgroundShells,
  readOpen,
  readOpenNow,
} from "./background.ts"
import type { LiveSignals } from "./liveness.ts"
import { limitFact, limitStopOf, type Probe, realProbe } from "./read-limit.ts"
import {
  type CliRow,
  type ErrorRow,
  type HookRow,
  liveDir,
  type OwnerRow,
  type ProcessRow,
} from "./record.ts"
import { readJson } from "./record-io.ts"

/**
 * The plan-limit stop of the task's owning session, for a report outside the App (`status`): the
 * same look as `readLive` makes, from the owner's process and hook rows.
 */
export async function readLimit(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  probe: Probe = realProbe,
): Promise<LiveSignals["limit"] | null> {
  const dir = liveDir(task.runtimeDir)
  const owner = (await readJson<OwnerRow>(ctx, join(dir, "owner.json")))?.key ?? null
  if (owner === null) return null
  const proc = await readJson<ProcessRow>(ctx, join(dir, owner, "process.json"))
  const hook = await readJson<HookRow>(ctx, join(dir, owner, "hook.json"))
  const cli = await readJson<CliRow>(ctx, join(dir, "cli.json"))
  const stop = limitStopOf(
    probe,
    proc?.agent ?? hook?.agent ?? null,
    proc?.transcript ?? null,
    Math.max(hook?.at ?? 0, cli?.at ?? 0),
    ctx.clock.now(),
    hook?.run?.id ?? null,
  )
  return stop === null ? null : limitFact(ctx, stop, hook?.run?.id ?? null)
}

/** The record file of a Copilot, Grok or Antigravity session: the one its hooks named, else found by id. */
function agentRecord(
  ctx: Ctx,
  agent: string | null,
  record: "copilot-events" | "grok-updates" | "antigravity-transcript",
  transcript: string | null,
  session: string | null,
): string | null {
  const named =
    transcript === null
      ? null
      : record === "copilot-events" && basename(transcript) === "events.jsonl"
        ? transcript
        : record === "grok-updates" && /[\\/]\.grok[\\/]sessions[\\/]/.test(transcript)
          ? join(dirname(transcript), "updates.jsonl")
          : null
  if (named !== null) return named
  if (session === null || (agent !== "copilot" && agent !== "grok" && agent !== "antigravity")) {
    return transcript
  }
  return ownRecordPath(ctx, agent, ctx.env.cwd(), session) ?? transcript
}

function backgroundForRecord(
  ctx: Ctx,
  recordKind: Exclude<ReturnType<typeof wakesOf>, { wakes: "alone" | "unknown" }>["record"],
  details: {
    agent: string | null
    record: string | null
    session: string | null
    hook: HookRow | null
  },
  now = false,
): boolean {
  const { agent, record, session, hook } = details
  if (recordKind === "claude-transcript")
    return record !== null && (now ? readOpenNow(recordKind, record) : readBackgroundShells(record))
  // The databases are asked only at a turn end, the one moment the answer is used.
  if (recordKind === "codex-goals") return hook?.end === "turn-end" && codexGoalActive(ctx, session)
  if (recordKind === "opencode-database") {
    return hook?.end === "turn-end" && (session === null || opencodeOpenWork(ctx, session))
  }
  const path = agentRecord(ctx, agent, recordKind, record, session)
  if (now) return path !== null && readOpenNow(recordKind, path)
  return path === null || readOpen(recordKind, path, true)
}

/**
 * Whether something may still wake the step's owning session by itself after its turn ended, so the
 * turn end is no wait on the person (agents/wakes.ts per agent). An agent whose harness never wakes
 * it: false. One whose record says what is open: that record (background.ts), Claude Code's as
 * a4437dd3a read it. One whose record cannot say, or an agent not known: true.
 */
export async function readBackground(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<boolean> {
  const dir = liveDir(task.runtimeDir)
  const owner = (await readJson<OwnerRow>(ctx, join(dir, "owner.json")))?.key ?? null
  if (owner === null) return false
  const proc = await readJson<ProcessRow>(ctx, join(dir, owner, "process.json"))
  const hook = await readJson<HookRow>(ctx, join(dir, owner, "hook.json"))
  const agent = proc?.agent ?? hook?.agent ?? null
  const wakes = wakesOf(agent)
  if (wakes.wakes === "alone") return false
  if (wakes.wakes === "unknown") return true
  return backgroundForRecord(ctx, wakes.record, {
    agent,
    record: proc?.transcript ?? null,
    session: proc?.sessionId ?? null,
    hook,
  })
}

/**
 * Whether this session's own record shows background work open that wakes it, asked by its Stop hook:
 * read whole, and a record that cannot be read shows none.
 */
export async function sessionBackground(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
): Promise<boolean> {
  const dir = join(liveDir(task.runtimeDir), keyOf(session))
  const proc = await readJson<ProcessRow>(ctx, join(dir, "process.json"))
  const hook = await readJson<HookRow>(ctx, join(dir, "hook.json"))
  const agent = proc?.agent ?? hook?.agent ?? null
  const wakes = wakesOf(agent)
  if (wakes.wakes !== "record") return false
  const record = proc?.transcript ?? null
  return backgroundForRecord(ctx, wakes.record, { agent, record, session, hook }, true)
}

/** QualityLayer's own refusal for the task, when one is open: what it is and how often it came. */
export async function readRefusal(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<
  (Pick<ErrorRow, "lead" | "words" | "count" | "at" | "since"> & { errors: number }) | null
> {
  const row = await readJson<ErrorRow>(ctx, join(liveDir(task.runtimeDir), "errors.json"))
  return row === null
    ? null
    : {
        lead: row.lead,
        words: row.words,
        count: row.count,
        errors: row.errors ?? 1,
        at: row.at,
        since: row.since,
      }
}
