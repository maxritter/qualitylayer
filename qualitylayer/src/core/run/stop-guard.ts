// Unified workflow stop-continuation guard shared by managed (in-App) and external
// (Antigravity, Claude Code, Codex, Cursor, Copilot, Grok, Pi, OpenCode) sessions.
// Prevents silent premature stops during autonomous workflow stages while strictly honoring
// user cancellations, errors/limits, side questions and human boundaries.

import { join } from "node:path"
import { verify } from "#licence"
import type { Ctx } from "../../ctx.ts"
import { backgroundWait } from "../live/background-wait.ts"
import { CONTINUATION_MARKER, isCleanStopPayload } from "../live/hook-payload.ts"
import { workflowOwnerKey } from "../live/record.ts"
import { readBuildLead } from "../next/build-lead.ts"
import { keyOf } from "../task/binding.ts"
import { turnWords } from "../task/prompt-words.ts"
import type { Task } from "../task/store.ts"
import { activeAutonomousStep, isBuildRun } from "./autonomous-step.ts"
import { picksUpBuild } from "./build-pickup.ts"
import type { StopCause } from "./contracts.ts"
import { richWorkflowProgress } from "./stop-guard-progress.ts"
import {
  guardPathByKey,
  mutatePath,
  mutateState,
  readState,
  type StopGuardState,
} from "./stop-guard-state.ts"

const MAX_REVISITS_PER_FINGERPRINT = 2
export const MAX_CONTINUATIONS_PER_TURN = 6

export type StopGuardDecision =
  /** `halt`: the step is not finished and nothing waits. */
  | { action: "allow"; reason: string; halt?: StopCause }
  | { action: "continue"; reason: string; fingerprint: string }

/**
 * A new turn. A message the harness wrote is not the person's: nothing changes, the caps included.
 * The person's own message counts afresh, and only their question or their stop switches the guard off.
 */
export async function recordTurnPrompt(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
  prompt: string,
): Promise<void> {
  // The guard's own continuation is the same turn.
  if (!session || prompt.includes(CONTINUATION_MARKER)) return
  const said = turnWords(prompt)
  if (said === "harness") return
  await mutateState(ctx, task, session, (state) => {
    state.continuations = 0
    state.seenFingerprints = {}
    state.askedWait = null
    if (said === "stop") state.off = "stop"
    else if (said === "question") state.off ??= "question"
    // After a stop, words that do not say to go on ("thanks") leave it to the agent's next command.
    else state.off = said === "work" && state.off === "stop" ? "question" : null
  })
}

/** The person cut the turn short (Esc, a cancel), which asks the agent to stop as much as words do. */
export async function recordTurnInterrupted(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
): Promise<void> {
  await mutateState(ctx, task, session, (state) => {
    state.off = "stop"
  })
}

/**
 * Whether the person told this session to stop and has not sent it on since: what waits for it stays
 * queued, and nothing continues it.
 */
export async function heldByPerson(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  session: string,
): Promise<boolean> {
  return (await readState(ctx, guardPathByKey(task.runtimeDir, keyOf(session)))).held
}

/** The person acted on the task in the App (an answer, a decision, feedback), which sends it on. */
export async function releaseHeld(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<void> {
  const dir = join(task.runtimeDir, "stop-intent")
  for (const name of await ctx.fs.readdir(dir).catch(() => [] as string[])) {
    const path = join(dir, name)
    if (!name.endsWith(".json") || !(await readState(ctx, path)).held) continue
    await mutatePath(ctx, task.runtimeDir, path, (state) => {
      state.off = null
    })
  }
}

/**
 * The session that owns the step ran a workflow command: a question is behind it and the work goes on.
 * The person's stop holds until their next message.
 */
export async function armStepOwner(ctx: Ctx, runtimeDir: string, key: string): Promise<void> {
  if ((await workflowOwnerKey(ctx, { runtimeDir })) !== key) return
  const path = guardPathByKey(runtimeDir, key)
  if ((await readState(ctx, path)).off !== "question") return
  await mutatePath(ctx, runtimeDir, path, (state) => {
    if (state.off === "question") state.off = null
  })
}

/**
 * The session the step belongs to: its owner, the lead the build is recorded for (a visitor's command
 * can move the owner row), or the App's build run, or a session outside the App, that took an approved
 * build and has not run `build start` yet.
 */
async function worksOnStep(ctx: Ctx, task: Task, session: string): Promise<boolean> {
  const owner = await workflowOwnerKey(ctx, task)
  const key = keyOf(session)
  if (owner === null || owner === key) return true
  if ((await readBuildLead(ctx, task))?.session === key || isBuildRun(ctx, task, session))
    return true
  return picksUpBuild(ctx, task, session)
}

type StopAt = {
  record: string
  fingerprint: string
  /** Something of its own is open, and only the agent knows whether it waits for it. */
  unsure: boolean
  step: NonNullable<Awaited<ReturnType<typeof activeAutonomousStep>>>
  slug: string
  work: string
  /** The turn goes on because this guard sent it on; null where the agent's hook does not say. */
  again: boolean | null
}

/** Claude Code, Codex, Grok and Copilot send the first of these, Antigravity the second, the others none. */
function goesOn(payload: Record<string, unknown>): boolean | null {
  const said = payload.stop_hook_active ?? payload.continuation_active
  return typeof said === "boolean" ? said : null
}

/** The decision inside an unfinished step. An agent that may be waiting is asked once, never called stopped. */
function decide(state: StopGuardState, at: StopAt): StopGuardDecision {
  const { record, fingerprint, unsure, step, slug, work, again } = at
  const stops = (reason: string, halt: StopCause): StopGuardDecision =>
    unsure ? { action: "allow", reason: "own-background-work" } : { action: "allow", reason, halt }
  if (state.off !== null)
    return stops(`person-${state.off}`, { kind: state.held ? "asked" : "answered" })
  // It was asked in this turn whether it waits, and ending the turn again is the answer: what its
  // command records meanwhile is no reason to ask once more. Where no hook says that the turn goes on,
  // the agent's own work since then does: a server it forgot never ends a build it went on with.
  if (unsure && state.askedWait !== null && (again ?? state.askedWait === work))
    return stops("waits", { kind: "unfinished" })
  if (state.record !== null && state.record !== record) state.continuations = 0
  if (state.continuations >= MAX_CONTINUATIONS_PER_TURN)
    return stops("per-turn-cap", { kind: "unfinished" })
  const visits = state.seenFingerprints[fingerprint] ?? 0
  if (visits >= (unsure ? 1 : MAX_REVISITS_PER_FINGERPRINT))
    return stops("no-progress-or-oscillation", { kind: "unfinished" })
  state.continuations += 1
  state.record = record
  state.askedWait = unsure ? work : null
  state.seenFingerprints[fingerprint] = visits + 1
  const waits = unsure
    ? " If you are waiting for your own background command, end your turn again: its end wakes you."
    : ""
  return {
    action: "continue",
    fingerprint,
    reason: `Task ${slug} is still in ${step.stepLabel}. Run \`qualitylayer next --json\` and continue until ${step.finishLabel}. If the person asked you to stop or wait, end your turn instead.${waits} ${CONTINUATION_MARKER}`,
  }
}

/** Sends a session that stopped inside its unfinished step on, unless nothing it runs can go on now. */
async function decideInStep(
  ctx: Ctx,
  task: Task,
  session: string,
  payload: Record<string, unknown>,
  step: StopAt["step"],
): Promise<StopGuardDecision> {
  // Every command it would be sent back to refuses: the agent stops and says why. Never the network.
  const licensed = await (ctx.admission?.check() ?? verify(ctx, { passive: true }))
  if (!licensed.ok) return { action: "allow", reason: "no-licence", halt: { kind: "unfinished" } }

  // Its own background work starts its next turn: it waits, and the build is running.
  const open = await backgroundWait(ctx, task, session, payload)
  const unsure = open === "unsure"
  // A background factory's run is not asked whether it waits: nobody watches it, and each such
  // question costs a turn with the whole context.
  if (open === "work" || (unsure && task.factory?.background))
    return { action: "allow", reason: "own-background-work" }
  const progress = await richWorkflowProgress(ctx, task, unsure)
  return mutateState(ctx, task, session, (state) =>
    decide(state, {
      ...progress,
      unsure,
      step,
      slug: task.slug,
      again: goesOn(payload),
    }),
  )
}

/**
 * Decides whether a clean Stop event on an active workflow task should be blocked to keep the
 * agent moving, or allowed because a real human boundary, wait, or safety cap was hit.
 */
export async function evaluateStopGuard(
  ctx: Ctx,
  task: Task,
  session: string,
  payload: Record<string, unknown>,
): Promise<StopGuardDecision> {
  if (!isCleanStopPayload(payload)) return { action: "allow", reason: "non-clean-stop" }
  if (!(await worksOnStep(ctx, task, session)))
    return { action: "allow", reason: "not-workflow-owner" }
  const step = await activeAutonomousStep(ctx, task, session)
  if (step === null) return { action: "allow", reason: "boundary-or-wait" }
  return decideInStep(ctx, task, session, payload, step)
}
