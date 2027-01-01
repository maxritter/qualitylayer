// The task this session works on, read from git and the task files: the report `status --json`
// gives the Claude Code mod. Nothing here writes task state. It runs every few seconds in every
// session, so a read makes exactly one git call; everything else is a file read.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageSurface,
} from "../../factory-contracts.ts"
import { type TaskSummary, taskSummary } from "../../server/api.ts"
import { cockpitUrl, liveLock } from "../../server/lock.ts"
import { appLinkOpensHere } from "../../server/machines/served.ts"
import { statusOf } from "../../ui/live-status.ts"
import { homeNeedsYou } from "../../ui/model.ts"
import type { Answers } from "../config-values.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { FLOW_STEPS, flowStepOf } from "../flow.ts"
import { type GateFile, readGate } from "../gate/gate.ts"
import { type Activity, activity } from "../helpers.ts"
import { openCount } from "../items.ts"
import { atNow } from "../live/liveness.ts"
import { readLimit, readRefusal } from "../live/read.ts"
import { saidLines } from "../live/said.ts"
import { openNeeds, readNeeds } from "../need/need.ts"
import { readRun } from "../review/cross.ts"
import { autonomousNow } from "../review/in-review.ts"
import type { AnswerModeInfo } from "../task/answer-mode.ts"
import { taskItems } from "../task/items.ts"
import type { Stage } from "../task/machine.ts"
import { approvalsOf } from "../task/sides.ts"
import { readEvents, type Task } from "../task/store.ts"
import { type Checkout, GitSilent, liveTaskFor, probeCheckout } from "./checkout.ts"
import { type DecisionSummary, managerStatus, type WaitingOn } from "./manager.ts"

export { type Checkout, GitSilent, liveTaskFor, probeCheckout }

/** One step of the flow on a task's track: done, the one it stands on, or still to come. */
export type TrackStage = {
  id: string
  label: string
  /** Plan, Build (Implement) or Check (Verify): how the mod groups the steps. */
  group: "Plan" | "Build" | "Check"
  state: "done" | "now" | "todo"
}

const GROUPS: Record<string, TrackStage["group"]> = {
  plan: "Plan",
  implement: "Build",
  verify: "Check",
}

/** The Standard three steps with where the task stands; a shipped task has every step done. */
export function trackOf(stage: Stage): TrackStage[] {
  if (stage === "chat") return []
  const steps = FLOW_STEPS
  const at = steps.findIndex((step) => step.id === flowStepOf(stage))
  return steps.map((step, i) => ({
    id: step.id,
    label: step.label,
    group: GROUPS[step.id] ?? "Plan",
    state: stage === "shipped" || i < at ? "done" : i === at ? "now" : "todo",
  }))
}

const SURFACE_GROUPS: Partial<Record<StageSurface, TrackStage["group"]>> = {
  plan: "Plan",
  build: "Build",
  checks: "Check",
  reviews: "Check",
  verify: "Check",
}

/** A custom factory's own stages with where its run stands, as the App's stage track shows them. */
export function factoryTrackOf(run: ResolvedFactoryRun): TrackStage[] {
  const { stages, stageOrder } = run.pinnedSpec.blueprint
  let group: TrackStage["group"] = "Plan"
  const at = stageOrder.indexOf(run.executingStageId ?? "")
  return stageOrder.flatMap((id, place) => {
    const stage = stages[id]
    if (!stage) return []
    // A stage of the factory's own stands with the step before it; first of all, with the Plan.
    group = SURFACE_GROUPS[stage.surface] ?? group
    const last = run.attempts.findLast((attempt) => attempt.stageId === id)
    // A way chosen past a stage leaves it behind: nobody does it any more.
    const over = last
      ? ["passed", "skipped", "not-needed"].includes(last.status)
      : place < at || run.status === "completed"
    const now = run.executingStageId === id && run.status !== "completed"
    return [{ id, label: stage.displayName, group, state: now ? "now" : over ? "done" : "todo" }]
  })
}

async function taskTrack(ctx: Ctx, task: Task): Promise<TrackStage[]> {
  if (task.layout !== "factory-v1" || task.factory?.id === STANDARD_FACTORY_ID)
    return trackOf(task.stage)
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return run === null ? trackOf(task.stage) : factoryTrackOf(run)
}

/** A helper that has not reported for longer than this is no longer shown. */
const HELPER_SHOWN_MS = 30 * 60_000

/** What `qualitylayer status --json` reports for the open task: everything the terminal mod draws. */
export type StatusReport = {
  waiting_on: WaitingOn
  last_decision: DecisionSummary | null
  answer_mode: AnswerModeInfo
  /** Where the approvals happen and who last moved them; null fields before any change. */
  approval_mode: AnswerModeInfo
  /** `kind` is the task's kind in words: Feature or Bug fix. */
  task: {
    id: string
    slug: string
    title: string
    kind: string
    stage: Stage
    answers: Answers
    approvals: Answers
    /** The factory an agent chose for this task, and why. */
    factory?: { id: string; why: string }
  }
  /** The steps (a custom factory's stages) grouped Plan, Build and Check, with where the task stands. */
  track: TrackStage[]
  /** The gate waiting for the user, null once decided. */
  gate: { target: string; minutes: number; cockpit: string | null } | null
  /** What the agent of a build is at, in its own words; null when it gave none, and outside Implement. */
  doing: string | null
  /** Until version 17: a session opened with 16.0 keeps that version's band, which needs this list. */
  quality: []
  helpers: {
    id: string
    role: string | null
    model: string | null
    model_source?: "requested" | "unknown"
    state: "queued" | "running" | "done" | "failed" | "timed_out"
    line: string
    minutes: number
  }[]
  /** The second opinion on the built change when it exists, else on the Plan. */
  review: {
    name: string
    model: string
    state: string
    findings: number | null
    line: string | null
  } | null
  /** How many items wait for the person in this task, for the band; never what is left to build. */
  open_items: number
  /** Whether the task stands in Home's Needs you, with the App's words for it; null when it does not. */
  needs_you: { words: string } | null
  /** The open question: the band names it, and `asked_in` says which place asks it. */
  question: string | null
  asked_in: "app" | "agent" | null
  /** What the build needs from the person (a key, a login), still open; `waiting` once nothing else is left. */
  needs: { for: string; what: string; waiting: boolean }[]
  /** QualityLayer's own refusal, how often it came in a row and how many errors the latest named; null when there is none. */
  refusal: { lead: string; words: string; count: number; errors: number } | null
  /** The task's agent stopped on its plan limit: when the plan resets (null when unsaid). Absent when it did not. */
  limit?: { at: number | null; resetsAt: number | null; window: string | null }
}

/** The role a task's current set of helpers was handed out for; `activity` does not carry it. */
async function helperRole(ctx: Ctx, task: Task): Promise<string | null> {
  try {
    const file = JSON.parse(await ctx.fs.readFile(join(task.runtimeDir, "helpers.json"))) as {
      role?: unknown
    }
    return typeof file.role === "string" ? file.role : null
  } catch {
    return null
  }
}

async function pendingGateReport(
  ctx: Ctx,
  task: Task,
  gateFile: GateFile | null,
  now: number,
): Promise<StatusReport["gate"]> {
  if (gateFile?.decision !== "pending") return null
  const lock = appLinkOpensHere(ctx.home) ? await liveLock(ctx) : null
  return {
    target: gateFile.target,
    minutes: Math.round((now - gateFile.opened) / 60_000),
    cockpit: lock !== null ? cockpitUrl(lock, `${task.repoId}~${task.slug}`) : null,
  }
}

function helpersReport(
  running: Activity[],
  role: string | null,
  now: number,
): StatusReport["helpers"] {
  return running.flatMap((row) =>
    row.at !== null && row.line !== null && now - row.at < HELPER_SHOWN_MS
      ? [
          {
            id: row.id,
            role: row.role ?? role,
            state: row.state,
            model: row.model ?? null,
            model_source: row.model ? ("requested" as const) : ("unknown" as const),
            line: row.line,
            minutes: Math.round((now - row.at) / 60_000),
          },
        ]
      : [],
  )
}

async function reviewReport(ctx: Ctx, task: Task): Promise<StatusReport["review"]> {
  const run = (await readRun(ctx, task, "verify")) ?? (await readRun(ctx, task, "plan"))
  if (run === null) return null
  return {
    name: run.name,
    model: run.model,
    state: run.state,
    findings: run.findings ?? null,
    line: run.state === "running" ? (run.line ?? null) : null,
  }
}

function taskSummaryHeader(task: Task, kind: string): StatusReport["task"] {
  return {
    answers: task.answers,
    approvals: approvalsOf(task),
    id: `${task.repoId}~${task.slug}`,
    slug: task.slug,
    title: task.title,
    kind,
    stage: task.stage,
    ...(task.factory?.why ? { factory: { id: task.factory.id, why: task.factory.why } } : {}),
  }
}

/**
 * The report for the task this session works on, or null when none is live. Reads only, from the
 * task files and one git call.
 */
export async function statusFor(
  ctx: Ctx,
  checkout: Checkout,
  sessionId = "",
  options: { boundOnly?: boolean; task?: Task } = {},
): Promise<StatusReport | null> {
  const task = options.task ?? (await liveTaskFor(ctx, checkout, sessionId, options))
  if (task === null) return null
  const gateFile = await readGate(ctx, task)
  const activities = await activity(ctx, task, { remember: false })
  const management = await managerStatus(ctx, task, activities, gateFile)
  const read = await taskSummary(ctx, `${task.repoId}~${task.slug}`)
  const summary = read.ok ? read.data : null
  if (task.type === "chat" || task.type === "review") {
    return {
      task: taskSummaryHeader(task, task.type === "chat" ? "Chat" : "Review"),
      track: [],
      gate: null,
      doing: null,
      quality: [],
      helpers: [],
      review: null,
      open_items: 0,
      needs_you: needsYouOf(ctx, summary),
      ...management,
      ...(await liveFields(ctx, task)),
    }
  }
  const now = ctx.clock.now()
  const running = activities.filter((row) => row.kind === "helper")
  return {
    task: taskSummaryHeader(task, task.type === "bugfix" ? "Bug fix" : "Feature"),
    track: await taskTrack(ctx, task),
    gate: await pendingGateReport(ctx, task, gateFile, now),
    doing: await doingOf(ctx, task, summary),
    quality: [],
    helpers: helpersReport(running, await helperRole(ctx, task), now),
    review: await reviewReport(ctx, task),
    open_items: await openItemsOf(ctx, task, gateFile),
    needs_you: needsYouOf(ctx, summary),
    ...management,
    ...(await liveFields(ctx, task)),
  }
}

/** Home's own answer for this task (ui/model.ts `homeNeedsYou`), so the band never works it out apart. */
function needsYouOf(ctx: Ctx, summary: TaskSummary | null): { words: string } | null {
  const now = ctx.clock.now()
  if (summary === null || !homeNeedsYou(summary, now)) return null
  return { words: statusOf(summary, now).row.words }
}

const DOING_MAX = 100

/** What the agent is at since the build began, as its page says it. */
async function doingOf(ctx: Ctx, task: Task, summary: TaskSummary | null): Promise<string | null> {
  if (task.stage !== "implement") return null
  const since = (await readEvents(ctx, task)).findLast((event) => event.to === "implement")?.ts
  const said = await saidLines(ctx, task, Number(since ?? 0)).catch(() => [])
  const words = atNow(summary?.live?.signals?.todo, said.at(-1), Number(since ?? 0))
  if (words === undefined) return null
  return words.length > DOING_MAX ? `${words.slice(0, DOING_MAX - 1).trimEnd()}…` : words
}

/** The live part of the report: the build's open needs, a refusal (core/live, core/need). */
async function liveFields(
  ctx: Ctx,
  task: Task,
): Promise<Pick<StatusReport, "needs" | "refusal" | "limit">> {
  const refusal = await readRefusal(ctx, task)
  const limit = await readLimit(ctx, task).catch(() => null)
  return {
    ...(limit ? { limit } : {}),
    needs: openNeeds(await readNeeds(ctx, task)).map((n) => ({
      for: n.for,
      what: n.what,
      waiting: n.waiting !== null,
    })),
    refusal:
      refusal !== null
        ? {
            lead: refusal.lead,
            words: refusal.words,
            count: refusal.count,
            errors: refusal.errors,
          }
        : null,
  }
}

/** Items waiting for the person; a task that holds none the list can show (or whose items cannot be read) says 0. */
async function openItemsOf(ctx: Ctx, task: Task, gate: Awaited<ReturnType<typeof readGate>>) {
  // The band asks often: read the items only where one can be open (as the App's task list does).
  const here = gate?.decision === "pending" || task.stage === "plan"
  // In the agents' steps nothing waits for the person, whatever gate file was left behind: the
  // same rule as the App's Needs you, so the band and Home never count differently.
  if (!here || (await autonomousNow(ctx, task))) return 0
  try {
    return openCount(await taskItems(ctx, task, gate))
  } catch {
    return 0
  }
}
