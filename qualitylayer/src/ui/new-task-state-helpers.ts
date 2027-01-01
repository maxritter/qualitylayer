import { useEffect, useState } from "react"
import type { HistorySession } from "../core/agents/history-sessions.ts"
import type { NativeAgent } from "../core/agents/ids.ts"
import type { DefaultsAgent, PlanningDefaults } from "../core/config-values.ts"
import type { FactoryLaunchSelection } from "../factory-contracts.ts"
import type { AgentHistoryApi } from "./agent-history-api.ts"
import type { LaunchBranchResolved } from "./run/LaunchBranch.tsx"

type SessionList = { total: number; sessions: HistorySession[] }

/**
 * The sessions an agent already has in the chosen project, read once per folder while `enabled`.
 * `null` is "not known": still reading, not asked, or the read failed (the card says nothing then,
 * rather than claiming there are none).
 */
export function useFolderSessions(
  api: AgentHistoryApi,
  path: string | null,
  enabled: boolean,
): SessionList | null {
  const [read, setRead] = useState<{ path: string; list: SessionList } | null>(null)
  useEffect(() => {
    if (!enabled || path === null) return
    const stop = new AbortController()
    void api.sessions(path, stop.signal).then(
      (list) => {
        if (!stop.signal.aborted) setRead({ path, list })
      },
      () => {
        if (!stop.signal.aborted) setRead(null)
      },
    )
    return () => stop.abort()
  }, [api, path, enabled])
  return enabled && read?.path === path ? read.list : null
}

/** How long ago a session was last written, in the resume list's words: "2 h", "Yesterday", "3 d". */
export function sessionAge(at: number, now = Date.now()): string {
  const minutes = Math.max(0, Math.round((now - at) / 60_000))
  if (minutes < 1) return "now"
  if (minutes < 60) return `${minutes} min`
  if (minutes < 24 * 60) return `${Math.round(minutes / 60)} h`
  const days = Math.floor(minutes / (24 * 60))
  return days < 2 ? "Yesterday" : `${days} d`
}

/** "14 messages"; a record longer than the read counts "14+ messages", never a guessed exact number. */
export function messageCount(session: Pick<HistorySession, "messages" | "approximate">): string {
  const n = `${session.messages}${session.approximate ? "+" : ""}`
  return session.messages === 1 && !session.approximate ? "1 message" : `${n} messages`
}

/**
 * What the App's server is asked to start to resume a session as a Chat: the Chat task the history
 * route made, run in the folder the session ran in, with the agent's own conversation resumed.
 */
export function resumeRequest(task: string, session: { agent: string; id: string }, cwd: string) {
  return {
    agent: session.agent as "claude-code" | "codex",
    purpose: { kind: "task" as const, task },
    cwd,
    works: "checkout" as const,
    mode: "plain" as const,
    settings: { answers: "app" as const },
    resumeNative: session.id,
    idempotencyKey: `resume:${task}:${session.id}`,
  }
}

/** A plan pasted into New task travels under this name; the server reads it as pasted text (task/adoption.ts). */
export const PASTED_PLAN_FILE = "pasted-plan.md"
/** The files that can be an original plan: one HTML, Markdown or text document. Pictures and PDFs stay context. */
export const PLAN_FILE = /\.(md|markdown|txt|html)$/i

/** What the App's server is asked to start for a new task. */
export function startRequest(choice: {
  agent: DefaultsAgent
  prompt: string
  kind: "feature" | "bugfix" | "chat" | "review"
  cwd: string
  resolved: LaunchBranchResolved
  values: PlanningDefaults
  /** The launch file holding the person's existing plan; the server adopts it as the original. */
  fromPlan?: string
  /** The launch file holding the shared page the task builds from. */
  design?: string
  /** The ticket link the task starts from; `prompt` is then the words beside it. */
  from?: string
  title?: string
  /** The agent picks the task's factory. */
  automatic?: boolean
  /** A feature's extra planners, kept with the task the server makes (review/planners.ts). */
  planners?: readonly { agent: NativeAgent; model: string; effort: string }[]
  /** Optional v16 factory selection when launching on a custom factory or with explicit parameters. */
  factory?: FactoryLaunchSelection
}) {
  const { values } = choice
  // A review starts in the checkout itself: it reviews the current branch there, and checks a pull
  // request out in a worktree of its own.
  const resolved: LaunchBranchResolved =
    choice.kind === "review"
      ? { works: "checkout", branch: "", name: "", plan: null, problem: null }
      : choice.resolved
  return {
    agent: choice.agent,
    ...(choice.planners?.length
      ? {
          planners: choice.planners.map((p) => ({
            agent: p.agent,
            model: p.model,
            ...(p.effort !== "" ? { effort: p.effort } : {}),
          })),
        }
      : {}),
    ...(choice.factory !== undefined ? { factory: choice.factory } : {}),
    purpose: {
      kind: "new-task" as const,
      request: choice.prompt,
      ...(choice.title !== undefined ? { title: choice.title } : {}),
      // A factory runs a review as its own kind of task; only QualityLayer's own review is type review.
      type:
        choice.kind === "review" && choice.factory !== undefined
          ? ("feature" as const)
          : choice.kind,
      ...(choice.from !== undefined ? { from: choice.from } : {}),
      ...(choice.fromPlan !== undefined ? { fromPlan: choice.fromPlan } : {}),
      ...(choice.design !== undefined ? { design: choice.design } : {}),
      ...(choice.automatic ? { automatic: true as const } : {}),
    },
    allocateTask: true,
    cwd: choice.cwd,
    works: resolved.works,
    ...(resolved.works !== "checkout" ? { branch: resolved.branch } : {}),
    ...(resolved.plan ? { worktreePath: resolved.plan.folder } : {}),
    settings: {
      answers: "app" as const,
      model: values.model,
      effort: values.effort,
    },
  }
}
