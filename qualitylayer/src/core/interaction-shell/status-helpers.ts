import type { TaskDetail } from "../../server/api.ts"
import agentsJson from "../agents/agents.json" with { type: "json" }
import { isNativeAgent } from "../agents/ids.ts"
import { ownStageName, promptStageOf } from "../factory-runtime/stage-hold.ts"
import { isAutonomousBuildStage } from "../flow.ts"
import { type Liveness, type LiveSignals, livenessOf, underWayWords } from "../live/liveness.ts"
import { launchAgent, stagePrompt } from "../run/launch-spec.ts"
import { drawsPage, workedOn } from "../stop/drawing.ts"
import { runningHelpers } from "./background-agents.ts"
import type { StatusInput } from "./status-input.ts"

export { backgroundAgents, runningHelpers } from "./background-agents.ts"

export type { StatusInput } from "./status-input.ts"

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
 * The finished change moved on since its review: the Verify header and Home say so by this one rule.
 * The checked code itself is known only on the task's own page.
 */
export const reviewRechecking = (
  task: Pick<StatusInput, "stage" | "verifyMode" | "reviewFix"> &
    Partial<Pick<TaskDetail, "reviewEvidence">>,
): boolean =>
  task.stage === "verify" &&
  (task.verifyMode === "rechecking" ||
    task.reviewFix !== undefined ||
    task.reviewEvidence?.current === false)

/** What is said of a change that moved on: it is checked again only while an agent is at work on it. */
export const movedOnWords = (
  task: Pick<StatusInput, "live" | "session" | "helpers">,
  now: number,
): string =>
  `${workedOn({ ...task, signals: task.live?.signals }, now) ? "rechecking · " : ""}changed since the review`

/**
 * The person's approval is all the task waits for: an open Plan or final approval, or the gate of a
 * factory's own stage. A Plan not written yet is still the agent's work, and so is a recheck that runs
 * (`beforeCall` takes its approval out before this is asked).
 */
export function awaitsApproval(task: StatusInput): boolean {
  if (task.factory?.gate) return true
  if (task.action === "review") return !planUnwritten(task)
  return task.action === "final"
}

/**
 * Where the task's agent stands, for every surface that says so. An agent whose process ended while
 * the approval is open has not stopped: it had nothing left to do, so its turn is over.
 */
export function agentLiveness(task: StatusInput, signals: LiveSignals, now: number): Liveness {
  const life = livenessOf(signals, now)
  // One that ended after the change moved on left its recheck undone: it stopped early.
  const finished = awaitsApproval(task) && task.verifyMode !== "rechecking"
  if (life.state !== "stopped" || !finished) return life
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
