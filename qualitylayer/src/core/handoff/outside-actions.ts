import { join } from "node:path"
import { type Ctx, err, type HarnessError, type Result } from "../../ctx.ts"
import { AGENT_NAMES, isNativeAgent } from "../agents/ids.ts"
import { liveDir, type ProcessRow } from "../live/record.ts"
import { readBuildLead } from "../next/build-lead.ts"
import type { Missing } from "../next/refusal.ts"
import type { RunRecord } from "../run/contracts.ts"
import { idleRunBoundary } from "../run/idle.ts"
import { listRuns, readHost, updateRun } from "../run/registry.ts"
import { sendToRun } from "../run/send-message.ts"
import { sessionKey } from "../task/binding.ts"
import { readSession, type Task } from "../task/store.ts"
import { plannerFinishMessage } from "./finish-message.ts"
import {
  BUILD_STEPS,
  builtPlace,
  type OutsideBuild,
  outsideBuild,
  planningRun,
  readJson,
  taskRuns,
} from "./outside.ts"

/** Someone typed into the planner's window this recently: QualityLayer does not speak over them. */
const TYPED_QUIET_MS = 31_000

export type PlannerFinish = { run: string; told: boolean }

function markRunHandedOff(ctx: Ctx, run: RunRecord, build: OutsideBuild): RunRecord | null {
  try {
    const marked = updateRun(ctx.home, run.id, run.generation, (current) =>
      current.handedOff || current.status !== "running"
        ? null
        : {
            handedOff: {
              agent: build.agent,
              session: build.session,
              at: new Date(ctx.clock.now()).toISOString(),
              sequence: current.eventSequence ?? 0,
              told: false,
            },
          },
    )
    return marked.handedOff?.session === build.session ? marked : null
  } catch {
    return null
  }
}

async function notifyIdlePlanner(
  ctx: Ctx,
  run: RunRecord,
  marked: RunRecord,
  agent: string | null,
  send: (run: RunRecord, text: string) => Promise<void>,
): Promise<boolean> {
  const lastInput = readHost(ctx.home, run.id)?.lastInputAt
  const typing = lastInput !== undefined && ctx.clock.now() - lastInput < TYPED_QUIET_MS
  // A planner in a turn learns it from its next `next` or `wait`; an idle one is told now.
  if (idleRunBoundary(marked) === undefined || typing || !marked.handedOff) return false
  try {
    await send(marked, plannerFinishMessage(agent))
    updateRun(ctx.home, run.id, run.generation, {
      handedOff: { ...marked.handedOff, told: true },
    })
    return true
  } catch {
    // The host is gone or of another generation: nothing to tell, nothing waits on it.
    return false
  }
}

/**
 * The outside build picked the task up: every App planning session of the task that still runs is
 * marked handed off, and one whose turn has ended (and that nobody typed into just now) is told so
 * in its window. Its host closes it at the end of its next turn. Idempotent: a marked run is left
 * alone. Never throws.
 */
export async function finishPlannerForOutsideBuild(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "slug" | "repoId" | "stage" | "repoRoot">,
  send: (run: RunRecord, text: string) => Promise<void> = (run, text) => sendToRun(ctx, run, text),
): Promise<PlannerFinish[]> {
  try {
    const runs = listRuns(ctx.home)
    const build = await outsideBuild(ctx, task, runs)
    if (build === null) return []
    const done: PlannerFinish[] = []
    for (const run of taskRuns(task, runs)) {
      if (!planningRun(run) || run.status !== "running" || run.handedOff) continue
      const marked = markRunHandedOff(ctx, run, build)
      if (marked === null) continue
      const told = await notifyIdlePlanner(ctx, run, marked, build.agent, send)
      done.push({ run: run.id, told })
    }
    return done
  } catch {
    return []
  }
}

/** A session that is not the task's build lead, and who the lead is. */
export type ForeignLead = {
  /** Why it may not settle the build's gates or answer its questions, in the person's words. */
  message: string
  /** Where the lead runs, as a phrase: "the App (Codex)", "another terminal (Claude Code)". */
  place: string
  where: "app" | "outside" | null
  agent: string | null
}

/**
 * From `build start` on, the session that took the build (next/build-lead.ts) leads it and owns
 * its gates, up to the final approval; a planner whose build was handed off is finished. Null
 * when `key` leads, when the task is not in a build step, when no session took the build, or when
 * the caller has no session key (a person at a plain terminal). Otherwise the refusal naming the
 * lead's place, for `gate decide` and `question answered`.
 */
export async function foreignBuildLead(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "slug" | "repoId" | "stage" | "repoRoot">,
  key: string | null = sessionKey(ctx.env),
): Promise<ForeignLead | null> {
  if (key === null || !BUILD_STEPS.has(task.stage)) return null
  const writer = await readBuildLead(ctx, task)
  if (writer === null || writer.session === null || writer.session === key) return null
  const place = await builtPlace(ctx, task).catch(() => null)
  const agent = place?.agent ?? null
  const who = agent !== null && isNativeAgent(agent) ? ` (${AGENT_NAMES[agent]})` : ""
  const where =
    place?.where === "app"
      ? `the App${who}`
      : place?.where === "outside"
        ? `another terminal${who}`
        : "another session"
  return {
    message: `This task's build runs in ${where}. Answer there, or review it in the App.`,
    place: where,
    where: place?.where ?? null,
    agent,
  }
}

/**
 * The refusal for a session that does not lead the build, with its moves: the person's decision in
 * the App, or this session takes the task over once the person says so (a resumed or new session of
 * theirs whose lead is gone).
 */
export function foreignLeadRefusal(
  message: string,
  slug: string,
  inApp = "the person's approval in the App",
): Result<never> {
  const missing: Missing[] = [
    { what: inApp, move: "qualitylayer next" },
    {
      what: "this session leads the task, once the person says so",
      move: `qualitylayer task takeover --task ${slug}`,
    },
  ]
  return err({ code: "not_owner", message, missing } as HarnessError)
}

/** How a session outside the App is woken with a message: Codex takes one through its own queue. */
export type OutsideWaker = (threadId: string, text: string, cwd: string) => "queued" | "waiting"

/**
 * The person answered here a question the outside session asked in its terminal: wake that session
 * with the answer through QualityLayer's message path, so it goes on without waiting for the person
 * to type there. Codex is woken through its own queue; another agent picks the answer up at its next
 * QualityLayer call. Returns how it was told; never throws.
 */
export async function wakeOutsideSession(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir" | "slug" | "repoId" | "stage" | "repoRoot">,
  text: string,
  wake?: OutsideWaker,
): Promise<"queued" | "waiting" | "not-woken"> {
  try {
    if (!wake) return "not-woken"
    const owner = await readJson<{ key?: unknown }>(
      ctx,
      join(liveDir(task.runtimeDir), "owner.json"),
    )
    const key =
      typeof owner?.key === "string" && /^[a-f0-9]{16}$/.test(owner.key) ? owner.key : null
    if (key === null) return "not-woken"
    const hook = await readJson<{ run?: unknown }>(
      ctx,
      join(liveDir(task.runtimeDir), key, "hook.json"),
    )
    const proc =
      hook?.run === undefined
        ? await readJson<ProcessRow>(ctx, join(liveDir(task.runtimeDir), key, "process.json"))
        : null
    if (
      proc?.agent !== "codex" ||
      !proc.sessionId ||
      !/^[A-Za-z0-9_-]{1,128}$/.test(proc.sessionId)
    )
      return "not-woken"
    const recorded = await readSession(ctx, task)
    return wake(proc.sessionId, text, recorded?.checkout ?? task.repoRoot)
  } catch {
    return "not-woken"
  }
}
