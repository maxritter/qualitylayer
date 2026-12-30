// Who runs a command: the one answer for everything that is the person's to decide.
//
// The environment alone proves nothing here: a run id or a session id can be copied, and a helper an
// agent starts reads what that agent wrote as if a person had typed it. So the processes above the
// command decide: the lead of a managed run, one agent outside the App, or a person's own terminal.
// Everything else is refused, and so is a session whose own record cannot be read.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { agentSession, detectAgent, sessionIdentity } from "../agents/detect.ts"
import { type ParentProcess, processesAbove } from "../agents/detect-process.ts"
import type { NativeAgent } from "../agents/ids.ts"
import { ownSession } from "./bind.ts"
import { codexLauncherChild } from "./codex-launcher.ts"
import type { RunRecord } from "./contracts.ts"
import { identityState, listRuns } from "./registry.ts"

/** The agent session a command runs in; `run` when the App manages it. */
export type CallerSession = { agent: NativeAgent; session: string; cwd: string; run: string | null }
/** Null: a person at a terminal of their own. */
export type SessionCaller = CallerSession | null

export const refuse = (message: string): Result<never> => err({ code: "not_owner", message })

const COPIED =
  "This command names another session than the one it runs in, so nothing was done. Run it in the session the person asked, with its environment unchanged."
export const HELPER =
  "A helper cannot decide for the person: they did not write its request. Report back, and let the session the person talks to run this command."
export const UNKNOWN =
  "QualityLayer could not confirm which agent session runs this command, so nothing was done. Run it again by itself in the foreground: one sent to the background or started by another program has no session above it. Or the person can run it in a terminal of their own, without --asked, or do it in the QualityLayer App."

const isShell = (run: RunRecord) => run.purpose.kind === "terminal" && run.purpose.shell === true

/** The managed runs whose own agent (or shell) is above this command, nearest first. */
function runsAbove(home: string, above: readonly ParentProcess[]) {
  const depth = new Map(above.map(({ pid }, index) => [pid, index]))
  return listRuns(home)
    .flatMap((run) => {
      const at = run.lead && depth.get(run.lead.pid)
      return run.lead && at !== undefined && identityState(run.lead) === "live" ? [{ run, at }] : []
    })
    .sort((a, b) => a.at - b.at)
}

const helperBetween = (run: RunRecord, between: readonly ParentProcess[]) =>
  between.some(({ pid, agent }) => agent !== null && !codexLauncherChild(run, pid))

function managedCaller(
  ctx: Ctx,
  run: RunRecord,
  between: readonly ParentProcess[],
): Result<SessionCaller> {
  const marker = ctx.env.get("QUALITYLAYER_RUN")
  if (marker && marker !== run.id) return refuse(COPIED)
  if (helperBetween(run, between)) return refuse(HELPER)
  if (run.agent === "other" || !run.nativeSession) return refuse(UNKNOWN)
  if (ownSession(ctx, run) !== run.nativeSession) return refuse(HELPER)
  return ok({ agent: run.agent, session: run.nativeSession, cwd: ctx.env.cwd(), run: run.id })
}

function outsideCaller(ctx: Ctx, above: readonly ParentProcess[]): Result<SessionCaller> {
  const agents = above.flatMap(({ agent }) => (agent === null ? [] : [agent]))
  const nearest = agents[0] ?? null
  const named = detectAgent(ctx.env, () => nearest) !== "unknown" || agentSession(ctx.env) !== null
  if (nearest === null && !named) return ok(null)
  if (agents.length > 1) return refuse(HELPER)
  const own = sessionIdentity(ctx.env, () => nearest)
  if (nearest === null || own?.agent !== nearest) return refuse(UNKNOWN)
  const managed = listRuns(ctx.home).some(
    (run) => run.nativeSession === own.id && run.lead && identityState(run.lead) === "live",
  )
  return managed
    ? refuse(COPIED)
    : ok({ agent: own.agent, session: own.id, cwd: ctx.env.cwd(), run: null })
}

/** The managed run this command belongs to, whatever its environment says; null outside one. */
export const runAbove = (ctx: Ctx): RunRecord | null =>
  runsAbove(ctx.home, processesAbove(ctx) ?? []).find(({ run }) => !isShell(run))?.run ?? null

/**
 * Whether another agent started the one this command runs in, whose words are then that agent's. Only
 * what the processes above say for certain: a hook need not have its session's variables.
 */
export function startedByAgent(ctx: Ctx, above = processesAbove(ctx)): boolean {
  if (above === null) return false
  const lead = runsAbove(ctx.home, above).find(({ run }) => !isShell(run))
  if (lead) return helperBetween(lead.run, above.slice(0, lead.at))
  return above.filter(({ agent }) => agent !== null).length > 1
}

/** Which session runs this command, by the processes above it. */
export function sessionCaller(
  ctx: Ctx,
  above: readonly ParentProcess[] | null = processesAbove(ctx),
): Result<SessionCaller> {
  if (above === null) return refuse(UNKNOWN)
  const holders = runsAbove(ctx.home, above)
  const [lead] = holders.filter(({ run }) => !isShell(run))
  if (lead) return managedCaller(ctx, lead.run, above.slice(0, lead.at))
  const marker = ctx.env.get("QUALITYLAYER_RUN")
  // A shell tab of the App is the person's own terminal.
  if (marker && !holders.some(({ run }) => run.id === marker)) return refuse(COPIED)
  return outsideCaller(ctx, above)
}
