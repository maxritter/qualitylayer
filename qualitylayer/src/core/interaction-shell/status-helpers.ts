import type { BackgroundAgent } from "../../interaction/contracts.ts"
import type { TaskDetail, TaskSummary } from "../../server/api.ts"
import agentsJson from "../agents/agents.json" with { type: "json" }
import { isNativeAgent } from "../agents/ids.ts"
import { HELPER_FRESH_MS, HELPER_STALE_MS } from "../estimate.ts"
import { ownStageName, promptStageOf } from "../factory-runtime/stage-hold.ts"
import { isAutonomousBuildStage } from "../flow.ts"
import { type Liveness, type LiveSignals, livenessOf, underWayWords } from "../live/liveness.ts"
import { launchAgent, stagePrompt } from "../run/launch-spec.ts"
import { drawsPage } from "../stop/drawing.ts"

export type StatusInput = TaskSummary & Partial<Pick<TaskDetail, "question" | "outside">>

export const agentIdOf = (task: StatusInput) =>
  task.outside != null
    ? task.outside.agent
    : (task.live?.signals?.agent ?? task.session?.agent ?? null)

/** The command that starts the QualityLayer skill in the agent: its `invoke` in agents.json. */
export const invokeOf = (agent: string | null): string =>
  (isNativeAgent(agent)
    ? (agentsJson as unknown as Record<string, { invoke?: string }>)[agent]?.invoke
    : undefined) ?? "/ql"

/**
 * An approved task that has not landed, with an agent attached (a session or its live signals): its
 * conversation goes on, so it shows working, waiting on a permission or stopped like any other step.
 * Without an agent it reads as done; nothing is inferred from a process being alive.
 */
export function landingAgent(task: StatusInput): boolean {
  return (
    task.stage === "shipped" &&
    task.landing?.state === "landing" &&
    ((task.session ?? null) !== null || (task.live?.signals ?? null) !== null)
  )
}

/** The task's work is over: shipped with nobody attached, abandoned, or handed back. */
export const workEnded = (task: StatusInput): boolean =>
  (task.stage === "shipped" && !landingAgent(task)) ||
  task.stage === "abandoned" ||
  task.handedBack !== undefined

/** Resume the native client when known and continue the task's current stage. */
export function stoppedResume(task: StatusInput): string {
  const agent = launchAgent(agentIdOf(task))
  return stagePrompt(agent, task.slug, promptStageOf(task))
}

/** Whether the agents work on their own: Implement, and Verify until it turns to the person. */
export const autonomousTask = (task: Pick<StatusInput, "stage" | "verifyMode">): boolean =>
  // A recheck runs while the review is the person's (plan §3.2): the page stays theirs.
  task.verifyMode !== "rechecking" &&
  isAutonomousBuildStage(task.stage, task.verifyMode ?? undefined)

/**
 * The finished change moved on since its review and is being checked again: the Verify header and Home
 * say so by this one rule. The checked code itself is known only on the task's own page.
 */
export const reviewRechecking = (
  task: Pick<StatusInput, "stage" | "verifyMode" | "reviewFix"> &
    Partial<Pick<TaskDetail, "reviewEvidence">>,
): boolean =>
  task.stage === "verify" &&
  (task.verifyMode === "rechecking" ||
    task.reviewFix !== undefined ||
    task.reviewEvidence?.current === false)

/**
 * The person's approval is all the task waits for: an open Plan or final approval, or the gate of a
 * factory's own stage. A recheck, or a Plan not written yet, is still the agent's work.
 */
export function awaitsApproval(task: StatusInput): boolean {
  if (task.factory?.gate) return true
  if (task.action === "review") return !planUnwritten(task)
  return task.action === "final" && task.verifyMode !== "rechecking"
}

/**
 * Where the task's agent stands, for every surface that says so. An agent whose process ended while
 * the approval is open has not stopped: it had nothing left to do, so its turn is over.
 */
export function agentLiveness(task: StatusInput, signals: LiveSignals, now: number): Liveness {
  const life = livenessOf(signals, now)
  if (life.state !== "stopped" || !awaitsApproval(task)) return life
  return { state: "turn-end", at: life.at, last: life.last }
}

/** "17:23" today, "Dec 2, 17:23" another day, in the person's own clock. */
function resetClock(at: number, now: number): { time: string; day: string | null } {
  const date = new Date(at)
  const time = date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })
  const today = new Date(now).toDateString() === date.toDateString()
  return {
    time,
    day: today ? null : date.toLocaleDateString([], { month: "short", day: "numeric" }),
  }
}

/**
 * The words of a plan-limit stop: the row's "Limit · resets 17:23" (or the day, when it is not
 * today), and the line under "<Agent> hit its usage limit" for a planned resume or for the person.
 */
export function limitWords(
  limit: NonNullable<LiveSignals["limit"]>,
  now: number,
): { row: string; line: string } {
  const planned = limit.resumeAt != null
  if (limit.resetsAt === null) {
    return {
      row: "Usage limit",
      line: "Continue the session once it resets:",
    }
  }
  const { time, day } = resetClock(limit.resetsAt, now)
  const when = day === null ? time : `${day}, ${time}`
  return {
    row: `Limit · resets ${day ?? time}`,
    line: planned
      ? `It resets ${when}; QualityLayer continues the session then.`
      : `It resets ${when}. Continue the session after that:`,
  }
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

function implementDoingWords(task: StatusInput): string {
  const p = task.live?.progress
  if (p === null || p === undefined) return "building"
  if (typeof p.total !== "number") return p.words?.place || "building"
  const done = [`${p.done} of ${count(p.total, "task", "tasks")} done`, underWayWords(p.underWay)]
    .filter(Boolean)
    .join(" · ")
  return p.slice !== null ? `step ${p.slice.at} of ${p.slices} · ${done}` : done
}

const hasLiveSession = (task: StatusInput): boolean =>
  (task.session ?? null) !== null || (task.live?.signals ?? null) !== null

function verifyDoingWords(task: StatusInput, helpers: number): string {
  const { verifyMode } = task
  if (verifyMode === "yours" || verifyMode === "rechecking") return "preparing your review"
  const attended = helpers > 0 || hasLiveSession(task)
  if (!attended) return task.action === "final" ? "ready to approve" : "waiting for review"
  if (verifyMode === "fixing") {
    return helpers > 0
      ? `fixing the gaps · ${count(helpers, "helper", "helpers")} at work`
      : "fixing the gaps"
  }
  return helpers > 0
    ? `checking the change · ${count(helpers, "lane", "lanes")} running`
    : "checking the change"
}

/**
 * What the agent does in the task's step, in a few words that move with the step's own facts: the
 * build's place counted over the whole build (the same totals the step page counts, no internal
 * task ids), the helpers reading the code for the Plan and the lanes running in Verify.
 */
export const doingWords = (task: StatusInput, now = Date.now()): string =>
  drawsPage(task, now) ? "drawing the page" : stepWords(task, now)

function stepWords(task: StatusInput, now: number): string {
  const helpers = runningHelpers(task, now).length
  const own = workEnded(task) ? null : ownStageName(task.factory)
  if (own !== null) return `working on ${own}`
  if (task.stage === "implement") return implementDoingWords(task)
  if (task.stage === "verify") return verifyDoingWords(task, helpers)
  if (task.stage === "plan") {
    return helpers > 0
      ? `reading the code · ${count(helpers, "helper", "helpers")} at work`
      : "writing the Plan"
  }
  return task.stage === "shipped" ? "after your approval" : "reading the code"
}

/** Navigation names the step's work; raw tool commands remain in the session's details. */
export function doingNow(task: StatusInput, now = Date.now()): string {
  if (task.type === "review") return "Reviewing"
  return task.type === "chat" ? "Working" : doingWords(task, now)
}

/** What an open Plan approval says while its file still holds only the template. */
export const PLAN_UNWRITTEN = "Plan not written yet"

export const planUnwritten = (task: Pick<StatusInput, "stage" | "gate">): boolean =>
  task.stage === "plan" && task.gate?.decision === "pending" && task.gate.unwritten === true

/** The needs of the build the person has not set yet. */
export const openNeeds = (task: StatusInput): number =>
  autonomousTask(task) ? 0 : (task.live?.needs.filter((n) => n.state === "open").length ?? 0)

const ROLE_PATTERNS: readonly (readonly [RegExp, BackgroundAgent["role"]])[] = [
  // A task's Plan review reads the Plan: it is not a research helper.
  [/plan-review/i, "plan-review"],
  [/research/i, "research"],
  [/artifact|mockup/i, "artifact"],
  [/slice|build|fix/i, "building"],
  [/check|judge|security/i, "checking"],
  [/review/i, "review"],
]

function roleOf(value: string): BackgroundAgent["role"] {
  return ROLE_PATTERNS.find(([pattern]) => pattern.test(value))?.[1] ?? "other"
}

function helperStateOf(
  helper: StatusInput["helpers"][number],
  now: number,
): BackgroundAgent["state"] {
  if (helper.state === "timed_out") return "stopped"
  const staleLimit = helper.started == null ? HELPER_FRESH_MS : HELPER_STALE_MS
  const isQuiet =
    helper.state === "running" &&
    helper.at !== null &&
    (helper.at > now || now - helper.at >= staleLimit)
  if (isQuiet) return "quiet"
  return helper.state ?? (helper.at === null ? "queued" : "running")
}

function liveAgentRow(
  agent: NonNullable<LiveSignals["agents"]>[number],
  parent: string | null,
): BackgroundAgent {
  const subject = /^(default|agent|helper)\s*$/i.test(agent.words)
    ? "Work not reported"
    : agent.words.replace(/^[^·]+·\s*/, "")
  return {
    id: agent.id,
    parent,
    role: roleOf(agent.words),
    subject,
    state: agent.stopped === null ? "running" : "done",
    started: agent.started,
    ended: agent.stopped,
    doing: null,
  }
}

function helperAgentRow(
  helper: StatusInput["helpers"][number],
  parent: string | null,
  now: number,
): BackgroundAgent {
  // The review the Plan's draft starts (`review-plan`) is the Plan's, the change's is the other.
  const roleSource =
    helper.role ?? (helper.id === "review-plan" ? "plan-review" : (helper.kind ?? helper.id))
  const ended = helper.state === "done" || helper.state === "failed" ? helper.at : null
  return {
    id: helper.id,
    parent,
    role: roleOf(roleSource),
    subject: helper.label ?? helper.line ?? helper.budget?.name ?? helper.id,
    state: helperStateOf(helper, now),
    started: helper.started ?? null,
    ended,
    doing: helper.line,
  }
}

export function backgroundAgents(task: StatusInput, now = Date.now()): BackgroundAgent[] {
  const rows = new Map<string, BackgroundAgent>()
  const parent = task.live?.signals?.session ?? null
  for (const agent of task.live?.signals?.agents ?? []) {
    rows.set(agent.id, liveAgentRow(agent, parent))
  }
  for (const helper of task.helpers) {
    rows.set(helper.id, helperAgentRow(helper, parent, now))
  }
  return [...rows.values()]
}

/** The task's helpers and subagents at work now: what makes a waiting task still a running one. */
export function runningHelpers(task: StatusInput, now = Date.now()): BackgroundAgent[] {
  return backgroundAgents(task, now).filter((a) => a.state === "running")
}
