// The one live status of a task, in one place: the sidebar row, the board and what notifies. Seven states, from the task and the agent's signs
// of life (core/live): working, needs you here, your move outside the App, quiet, stopped, an
// error of QualityLayer's own, and done. Pure: the components draw it, the logic suites test it.

import { HELPER_FRESH_MS } from "../core/estimate.ts"
import { agentLiveness, stoppedResume } from "../core/interaction-shell/status-helpers.ts"
import { agentName, type Liveness } from "../core/live/liveness.ts"
import { beforeCall } from "../core/stop/drawing.ts"
import { approvedThere, askedThere } from "../core/task/asked-there.ts"
import type { LiveReport } from "../server/api.ts"
import type { TaskDetail, TaskSummary } from "./api.ts"
import { doneOrImplementStatus } from "./live-status-done.ts"
import { needsOrWaitingStatus, quietOrIdleStatus } from "./live-status-needs.ts"
import { stoppedOrBlockedStatus } from "./live-status-stopped.ts"
import { workingStatus } from "./live-status-work.ts"
import { type Groups, groupTasks } from "./model.ts"

export type StatusState =
  | "working"
  | "needs-you"
  | "your-move"
  | "quiet"
  | "stopped"
  | "error"
  | "done"

/** Where the page of a task that needs the person opens. */
export type StatusTarget =
  | { kind: "question" }
  | { kind: "need"; for: string }
  | { kind: "item"; id: string; view: string }
  | { kind: "view"; view: string }

/** The sidebar's row: the mark, five words, their tone, and the list it sorts into. */
export type StatusRow = {
  mark: "you" | "agent" | "quiet" | "stop" | "err" | "done"
  words: string
  tone: "amb" | "red" | null
  group: "you" | "running" | "shipped"
}

export type Status = {
  state: StatusState
  target: StatusTarget | null
  row: StatusRow
  /** The command that picks the work up again, when the move is the person's outside the App. */
  command: string | null
  /** The liveness the state came from (for the panel's signals). */
  liveness: Liveness
  /** The person's move is made in the terminal, where the task's agent runs: its words say so. */
  outside?: true
}

export type StatusInput = TaskSummary &
  Partial<Pick<TaskDetail, "shipped" | "question" | "implementStart">>

type Defaults = Pick<Status, "target" | "command" | "liveness">
export type StatusMaker = (s: Omit<Status, keyof Defaults> & Partial<Defaults>) => Status

const SHORT_NEED = 48
const NO_SIGNALS: Liveness = { state: "none" }

/** The slice or task is already identified beside the need. */
export function withoutNeedScope(what: string, includeIn = false): string {
  const suffix = /(?<!\s)\s+(for|in)\s+(?:slice|task)\s+\S+$/i.exec(what)
  return suffix !== null && (includeIn || suffix[1]?.toLowerCase() === "for")
    ? what.slice(0, suffix.index)
    : what
}

/** "A Stripe test key for slice 4" → "Stripe test key": the need in a few words. */
export function shortNeed(what: string): string {
  const first = (what.split(/(?<=[.!?])\s+|(?<!\s)\s+[—–]\s+|:\s/, 1)[0] ?? what).replace(
    /[.!?]$/,
    "",
  )
  const short = withoutNeedScope(first.replace(/^(an?|the)\s+/i, ""), true).trim()
  if (short.length <= SHORT_NEED) return short
  const cut = short.slice(0, SHORT_NEED + 1)
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).replace(/[,;]$/, "")}…`
}

/** The agents at work beside the session: its running subagents, or its helpers, whichever is more. */
export function agentsAtWork(task: StatusInput, now = Date.now()): number {
  const subagents = (task.live?.signals?.agents ?? []).filter((a) => a.stopped === null).length
  const helpers = (task.helpers ?? []).filter(
    (h) =>
      (h.state === undefined || h.state === "running") &&
      h.at !== null &&
      now - h.at < HELPER_FRESH_MS,
  ).length
  return Math.max(subagents, helpers)
}

/** The question the agent waits on: the live report's, or the task detail's own. */
export function questionOf(task: StatusInput): NonNullable<LiveReport["question"]> | null {
  if (task.question === undefined) return task.live?.question ?? null
  const q = task.question ?? null
  if (q === null) return null
  return {
    number: q.number,
    text: q.question,
    ahead: q.ahead ?? null,
    gate: q.gate ?? null,
    ...(q.settles ? { settles: q.settles } : {}),
    front: q.front === true,
    stopped: q.stopped?.at ?? null,
    looking: q.more?.taken !== undefined && q.more.cancelled === undefined,
  }
}

/**
 * The task's status at `now`. A task whose agent runs in the terminal asks and takes approval
 * there: where its status says the person's move is a question, a gate or an item, the row adds
 * " · in your own agent" so it never offers an answer the App does not take.
 */
export function statusOf(current: StatusInput, now = Date.now()): Status {
  const task = beforeCall(current, now)
  const status = liveStatusOf(task, now, task !== current)
  const question = questionOf(task)
  const there =
    status.target?.kind === "question"
      ? askedThere(task, question ? [question] : [], task.live?.signals, now)
      : approvedThere(task, task.live?.signals, now)
  if (
    !there ||
    status.state !== "needs-you" ||
    status.target?.kind === "need" ||
    (status.target === null && (task.live?.refusal?.count ?? 0) >= 2)
  )
    return status
  return {
    ...status,
    outside: true,
    row: { ...status.row, words: `${status.row.words} · in your own agent` },
  }
}

function livenessForTask(task: StatusInput, now: number): Liveness {
  const signals =
    task.live?.signals ??
    (task.session !== null
      ? {
          agent: task.session.agent,
          hook: null,
          tool: null,
          transcript: null,
          cli: { at: task.session.heartbeat, command: "" },
          question: null,
          process: "unknown" as const,
          end: null,
          agents: [],
        }
      : null)
  return signals !== null ? agentLiveness(task, signals, now) : NO_SIGNALS
}

/** A turn that ended while its helpers work goes on once they are back; after this long it counts as ended. */
const HELPERS_BACK_MS = 20 * 60_000

/** `waiting`: the open stop is still the agents', so a turn that ended calls nobody. */
function liveStatusOf(task: StatusInput, now: number, waiting: boolean): Status {
  const name = agentName(task.session?.agent ?? task.live?.signals?.agent ?? null)
  const liveness = livenessForTask(task, now)
  const base: Defaults = { target: null, command: null, liveness }
  const make: StatusMaker = (s) => ({ ...base, ...s })
  const resume = stoppedResume(task)
  const goesOn =
    liveness.state === "turn-end" &&
    now - liveness.at < HELPERS_BACK_MS &&
    agentsAtWork(task, now) > 0
  const held = waiting || goesOn
  return (
    doneOrImplementStatus(task, resume, make) ??
    // A question outlives the session that asked it: the App takes the answer.
    (liveness.state === "stopped" && liveness.why === "ended" && questionOf(task)?.gate === null
      ? null
      : stoppedOrBlockedStatus({ task, name, liveness, resume, now, make })) ??
    needsOrWaitingStatus({ task, name, liveness, now, resume, make }) ??
    quietOrIdleStatus({ task, name, liveness, resume, make, held }) ??
    workingStatus(task, now, make)
  )
}

/** The status sorts the task into Needs you: anything that waits for a person. */
export const statusNeedsYou = (task: StatusInput, now = Date.now()): boolean =>
  statusOf(task, now).row.group === "you"

/**
 * The sidebar's lists: what the task list always sorted into Needs you, and besides it every task
 * whose status waits for a person (your move, stopped, a need, twenty quiet minutes).
 */
export function groupByStatus(
  tasks: TaskSummary[],
  project: string,
  agent = "",
  now = Date.now(),
): Groups {
  const groups = groupTasks(tasks, project, agent, now)
  const moved = groups.progress.filter((t) => statusNeedsYou(t, now))
  return {
    ...groups,
    you: [...groups.you, ...moved],
    progress: groups.progress.filter((t) => !moved.includes(t)),
  }
}
