// The helpers and subagents of a task as rows: what each works on and whether it still runs.

import type { BackgroundAgent } from "../../interaction/contracts.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { HELPER_FRESH_MS, HELPER_STALE_MS } from "../estimate.ts"
import type { LiveSignals } from "../live/liveness.ts"
import type { StatusInput } from "./status-input.ts"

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

/** Whether a helper QualityLayer handed out still runs. */
export const helperAtWork = (helper: StatusInput["helpers"][number], now: number): boolean =>
  helperStateOf(helper, now) === "running"

const WORK_IN: Partial<Record<StatusInput["stage"], string>> = {
  plan: "plans",
  implement: "builds",
  verify: "checks",
}

/** What a helper does whose agent did not say what it was given: "Codex helper builds". */
export function unnamedWork({ live, session, stage }: StatusInput): string {
  const agent = live?.signals?.agent ?? session?.agent ?? null
  const name = agent === null ? undefined : AGENT_NAMES[agent as keyof typeof AGENT_NAMES]
  return `${name === undefined ? "Helper" : `${name} helper`} ${WORK_IN[stage] ?? "works"}`
}

function liveAgentRow(
  agent: NonNullable<LiveSignals["agents"]>[number],
  task: StatusInput,
  parent: string | null,
): BackgroundAgent {
  const subject = /^(?:default|agent|an agent|helper)\s*$/i.test(agent.words)
    ? unnamedWork(task)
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
    rows.set(agent.id, liveAgentRow(agent, task, parent))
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
