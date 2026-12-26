import { basename } from "node:path"
import { isNoProgressHalt, type RunPurpose, type RunRecord } from "../core/run/contracts.ts"
import { INTENT_HELPER_WAIT, intentFacts, intentWaitStatus } from "../core/run/intent.ts"
import { resumeLine } from "../core/run/launch-spec.ts"
import { identityState, readRun, updateRun } from "../core/run/registry.ts"
import { taskTitle } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { locate } from "./api.ts"

type Purpose<K extends RunPurpose["kind"]> = Extract<RunPurpose, { kind: K }>

const PURPOSE_TITLES: {
  [K in RunPurpose["kind"]]: (purpose: Purpose<K>, run: RunRecord) => string
} = {
  "new-task": (purpose) => taskTitle(purpose.request, purpose.title),
  task: (purpose) => purpose.task,
  terminal: (purpose, run) =>
    purpose.shell ? basename(run.binary?.path ?? "shell") : basename(run.cwd),
  artifact: (purpose, run) => run.artifactBinding?.title ?? purpose.file,
  factory: (purpose) => purpose.factory,
}

function titleOf<K extends RunPurpose["kind"]>(purpose: Purpose<K>, run: RunRecord): string {
  const title = Object.hasOwn(PURPOSE_TITLES, purpose.kind)
    ? PURPOSE_TITLES[purpose.kind as K]
    : undefined
  // A run kept from an earlier version can hold a purpose this one no longer starts.
  return title === undefined ? "Draft an answer" : title(purpose, run)
}

export function runTitleOf(run: RunRecord): string {
  return titleOf(run.purpose, run)
}

export function safeResumeLine(run: RunRecord): string {
  if (!run.nativeSession || run.agent === "other") return ""
  try {
    return resumeLine(run.agent, run.nativeSession)
  } catch {
    return ""
  }
}

export function isPendingFresh(ctx: Ctx, run: RunRecord): boolean {
  const predecessor = run.previousRun
  if (!predecessor) return false
  const source = readRun(ctx.home, predecessor.id)
  if (!source) return true
  if (
    source.generation !== predecessor.generation ||
    source.nativeSession !== predecessor.nativeSession
  )
    return true
  return source.fresh?.state !== "started" || source.fresh.destination !== run.id
}

function sameIntentSnapshot(
  current: RunRecord,
  run: RunRecord,
  intent: NonNullable<RunRecord["intent"]>,
): boolean {
  const cur = current.intent
  if (!cur) return false
  const sameRun =
    current.nativeSession === run.nativeSession &&
    current.eventSequence === run.eventSequence &&
    current.lead?.nativeStart === run.lead?.nativeStart
  return (
    sameRun &&
    cur.state === intent.state &&
    cur.reason === intent.reason &&
    cur.waitSince === intent.waitSince
  )
}

async function resolveNextIntent(
  ctx: Ctx,
  run: RunRecord,
  intent: NonNullable<RunRecord["intent"]>,
  waiting: boolean,
  blocked: boolean,
): Promise<NonNullable<RunRecord["intent"]> | null> {
  const processState = run.lead ? identityState(run.lead) : "dead"
  const taskId = run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined)
  if (
    processState === "live" &&
    taskId !== undefined &&
    taskId === intent.task &&
    run.nativeSession === intent.nativeSession
  ) {
    const found = await locate(ctx, taskId)
    if (found.ok && found.data.task.runtimeDir === run.taskRuntimeDir) {
      const facts = await intentFacts(ctx, found.data.task, run)
      if (facts.boundary === "wait" && facts.reason === INTENT_HELPER_WAIT) {
        return waiting
          ? null
          : {
              ...intent,
              state: "waiting",
              reason: INTENT_HELPER_WAIT,
              waitSince: new Date(ctx.clock.now()).toISOString(),
            }
      }
    }
  }
  if (blocked) return null
  return (await intentWaitStatus(ctx, run, processState)) ?? null
}

export async function refreshRunIntentWait(ctx: Ctx, run: RunRecord): Promise<RunRecord> {
  const intent = run.intent
  if (!intent) return run
  const waiting = intent.state === "waiting" && intent.reason === INTENT_HELPER_WAIT
  const blocked = isNoProgressHalt(intent)
  if (!waiting && !blocked) return run
  const next = await resolveNextIntent(ctx, run, intent, waiting, blocked)
  if (next === null || next === intent) return run
  try {
    return updateRun(ctx.home, run.id, run.generation, (current) =>
      sameIntentSnapshot(current, run, intent) ? { intent: next } : null,
    )
  } catch (cause) {
    const current = readRun(ctx.home, run.id)
    if (current && current.generation !== run.generation) return current
    throw cause
  }
}
