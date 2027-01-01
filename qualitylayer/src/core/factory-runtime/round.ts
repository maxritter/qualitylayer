// A round from its start to its end. The scheduler starts it when a stage has something open; it works in
// a process of its own, so it outlives a restart of the App, and the next tick closes one that died.

import { spawn } from "node:child_process"
import { closeSync, openSync } from "node:fs"
import { mkdir, realpath } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { requireAdmission } from "../licensing-client/admission.ts"
import { resolveRepo } from "../paths.ts"
import { nativeCommand } from "../platform.ts"
import { pidDomain, procStart } from "../process-info.ts"
import { selfCommand } from "../self.ts"
import { createTask, loadTask, type Task } from "../task/store.ts"
import {
  type Dispatched,
  type InboundDispatchCallback,
  pinnedLaunch,
  StartedInPart,
} from "./automation-dispatch.ts"
import { roundFile, runIsOver } from "./background.ts"
import { consentEnded } from "./enabled-automations.ts"
import { MOVES_A_ROUND } from "./round-actions.ts"
import { dropOldRounds, endRound, holdRound, reloaded } from "./round-end.ts"
import { frozenPlace } from "./round-frozen.ts"
import type { RoundParts } from "./round-parts.ts"
import { keepReserve, staffOf } from "./round-staff.ts"
import { type At, type Round, type RoundPlan, workStage } from "./round-stage.ts"
import type { StageWork } from "./round-work.ts"
import { changeSchedulerEntry } from "./scheduler-state.ts"
import { pinnedRunOf } from "./stage-text.ts"

/** The round's process: detached, with what it prints kept beside the task. */
async function startWorker(ctx: Ctx, task: Task): Promise<number | undefined> {
  const [command = "", ...args] = selfCommand(["factory", "round", task.slug])
  const [program = command, ...parameters] = nativeCommand(command, args)
  const {
    QUALITYLAYER_RUN: _run,
    QUALITYLAYER_TASK: _task,
    QUALITYLAYER_SESSION: _session,
    ...env
  } = process.env
  const own = Object.fromEntries(
    ["HOME", "USERPROFILE", "PATH"].flatMap((name) => {
      const value = ctx.env.get(name)
      return value === undefined ? [] : [[name, value]]
    }),
  )
  const log = openSync(join(task.runtimeDir, "round.log"), "a", 0o600)
  try {
    const child = spawn(program, parameters, {
      cwd: task.repoRoot,
      detached: true,
      windowsHide: true,
      stdio: ["ignore", log, log],
      env: { ...env, ...own, QUALITYLAYER_HOME: ctx.home },
    })
    await new Promise<void>((resolve, reject) => {
      child.once("spawn", resolve)
      child.once("error", reject)
    })
    child.unref()
    return child.pid
  } finally {
    closeSync(log)
  }
}

/** The stages with something new, as the round's name under Runs. */
function titleOf(run: ResolvedFactoryRun, work: readonly StageWork[]): string {
  const fresh = work.filter(({ state }) => state === "new")
  const names = fresh.map(({ stage }) => run.pinnedSpec.blueprint.stages[stage]?.displayName)
  return names.filter(Boolean).join(", ") || run.factoryName
}

const wordsOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

export async function startRound(
  ctx: Ctx,
  input: Parameters<InboundDispatchCallback>[0],
  work: StageWork[],
  parts: RoundParts,
  start: typeof startWorker = startWorker,
): Promise<Dispatched> {
  await requireAdmission(ctx)
  const { repoCtx, repo, factory, factoryRun } = await pinnedLaunch(ctx, input)
  const { automation, ref, frozen } = input
  if (!frozen) throw new Error("This trigger has no copy to run its commands in.")
  const staff = await staffOf(repoCtx, factoryRun, parts)
  await keepReserve(repoCtx, staff, automation.minPlanLeftPercent)
  const title = titleOf(factoryRun, work)
  const plan: RoundPlan = {
    ref,
    automationId: automation.id,
    consent: { digest: input.definitionDigest ?? "", frozen },
    root: join(await realpath(tmpdir()), `ql-round-${factoryRun.runId}`),
    work,
    changes: input.changes ?? "",
  }
  const task = await createTask(repoCtx, repo, title, { title, factory, factoryRun })
  try {
    await ctx.fs.writeFile(roundFile(task), JSON.stringify(plan), { mode: 0o600 })
    const round = { task: task.slug, root: plan.root, copy: frozen.id }
    // Held before it starts: whatever happens from here on, the next tick finds and closes it.
    await holdRound(ctx, plan, round)
    const pid = await start(repoCtx, task)
    if (pid !== undefined)
      await changeSchedulerEntry(ctx, ref, automation.id, (kept) =>
        // A round that is over already has let go.
        kept.round?.task === task.slug
          ? {
              ...kept,
              round: { ...round, pid, procStart: procStart(pid), pidDomain: pidDomain() },
            }
          : kept,
      )
  } catch (error) {
    await endRound(repoCtx, task, plan, `It could not start: ${wordsOf(error)}`)
    throw new StartedInPart(wordsOf(error))
  }
  return { task: task.slug, run: factoryRun.runId }
}

/** Why a run that is not over takes no more work in a round, where nobody can let it go on. */
function stuckWords(run: ResolvedFactoryRun): string {
  const attempt = run.attempts.at(-1)
  const why = attempt?.reason ?? attempt?.error ?? `its run is ${run.status}.`
  return `${attempt?.stageLabel ?? run.factoryName}: ${why}`
}

type Standing = { at: At } | { ended: string | null }

/** The stage the run stands on; or that the round is over: null at its own end, else why it stopped. */
async function standingOf(round: Round): Promise<Standing> {
  const { ctx } = round
  const task = await reloaded(ctx, round.task)
  const run = task && (await pinnedRunOf(ctx, task))
  if (!task || !run) return { ended: "Its record is gone." }
  round.task = task
  if (runIsOver(run)) return { ended: null }
  const attempt = run.attempts.find(({ attemptId }) => attemptId === run.executingAttemptId)
  const stage = attempt && run.pinnedSpec.blueprint.stages[attempt.stageId]
  return attempt && stage && run.status === "running"
    ? { at: { run, stage, attempt } }
    : { ended: stuckWords(run) }
}

/** Why the round takes up no further stage, or null. */
const toldToStop = async ({ signal, refused }: Round): Promise<string | null> =>
  signal.aborted ? "It was told to stop." : refused()

/** Works stage after stage; null when the run came to its end, else why it stopped. */
async function workThrough(round: Round): Promise<string | null> {
  let stopped: string | null = null
  for (;;) {
    const now = await standingOf(round)
    // The person may have ended the run meanwhile: that is its end then, not what a stage refused.
    if ("ended" in now) return now.ended
    stopped ??= await toldToStop(round)
    if (stopped !== null) return stopped
    const moved = await workStage(round, now.at)
    if (!moved.ok) stopped = `${now.at.stage.displayName}: ${moved.error.message}`
  }
}

/** The round of a task as its own process works it (`factory round <task>`). */
export async function runRound(
  ctx: Ctx,
  slug: string,
  parts: RoundParts,
  signal: AbortSignal = new AbortController().signal,
): Promise<void> {
  const repo = await resolveRepo(ctx)
  if (!repo.ok) throw new Error(repo.error.message)
  const task = await loadTask(ctx, repo.data, slug)
  const text = task && (await ctx.fs.readFile(roundFile(task)).catch(() => null))
  if (!task || !text) throw new Error(`${slug} is no round of a factory.`)
  const plan = JSON.parse(text) as RoundPlan
  const run = await pinnedRunOf(ctx, task)
  const automation = run?.pinnedSpec.automations[plan.automationId]
  if (!run || !automation || runIsOver(run)) throw new Error(`${slug} is over.`)
  const trigger = { ref: plan.ref, automationId: plan.automationId, checkoutRoot: task.repoRoot }
  const refused = () => consentEnded(ctx, trigger, plan.consent)
  // Made here and nowhere else: a second process for the same round stops at it and touches nothing.
  await mkdir(plan.root, { mode: 0o700 })
  let why: string | null = null
  try {
    why = await workThrough({
      ctx,
      task,
      plan,
      automation,
      parts,
      signal,
      refused,
      place: () => frozenPlace(ctx, trigger, plan.consent.frozen),
      moves: { left: MOVES_A_ROUND },
      worked: false,
    })
  } catch (error) {
    why = wordsOf(error)
  }
  await endRound(ctx, task, plan, why)
  await dropOldRounds(ctx, task, plan)
}
