// What a task's agent does now, as its button, its panel and the row beside the task's name say it:
// the server's reading, the App's own session where that knows it first, and the person's turn.

import {
  agentIdOf,
  asksInChat,
  backgroundAgents,
  shellStatus,
} from "../../core/interaction-shell/status.ts"
import { agentName, agoShort } from "../../core/live/liveness.ts"
import { runPermissionWaiting } from "../../core/run/contracts.ts"
import type { AgentStatus, ShellSnapshot } from "../../interaction/contracts.ts"
import { type Api, api as defaultApi, interactionApi, type TaskDetail } from "../api.ts"
import { useEventCount, useNow, useQuery } from "../hooks.ts"
import { type RunWindow, useOptionalRuns } from "../run-context.tsx"
import { permissionRunFor, startupRunFor } from "../runs-api.ts"
import { useTurnSnapshot, useTurnTask } from "../turn/projection.ts"
import { NO_AGENT_WORDS } from "./lines.ts"
import { nobodyWorks, startingRun } from "./nobody.ts"

export type ObservedRun = Pick<
  RunWindow,
  | "id"
  | "generation"
  | "nativeSession"
  | "agent"
  | "status"
  | "attention"
  | "terminalPrompt"
  | "waitSince"
>

function isSameActiveRun(status: AgentStatus, run: ObservedRun) {
  const same =
    !!run.nativeSession &&
    status.agent === run.agent &&
    status.signals?.sessionId === run.nativeSession
  if (!same || run.status !== "running" || status.state === "step-done") return false
  return run.attention !== "waiting" && run.terminalPrompt !== "permission"
}

function observedStatus(
  status: AgentStatus,
  run: ObservedRun | undefined,
  verifying: boolean,
): AgentStatus {
  if (!run) return status
  if (verifying && run.status === "running" && !runPermissionWaiting(run)) return status
  if (isSameActiveRun(status, run)) return status
  const stopped = run.status === "stopped" || run.status === "failed"
  const waiting = run.attention === "waiting" || runPermissionWaiting(run)
  const words = {
    validated: "Starting",
    starting: "Starting",
    running: "Running in the App",
    stopping: "Stopping…",
    stopped: "Stopped",
    failed: "Could not start",
  }[run.status]
  return {
    ...status,
    agent: run.agent,
    state: stopped ? "stopped" : waiting ? "waits-for-you" : "working",
    doing:
      waiting && !stopped
        ? runPermissionWaiting(run)
          ? "Waiting for permission"
          : "Waiting for you"
        : words,
    signals: null,
    since: null,
    lastActivity: null,
    blocked: waiting && !stopped,
    resume: null,
  }
}

function chipAriaWords(status: AgentStatus, now: number) {
  if (
    status.state === "quiet" &&
    status.doing !== "No active turn" &&
    status.signals?.limit == null
  ) {
    const age = status.lastActivity === null ? null : agoShort(now - status.lastActivity)
    return `quiet ${age ?? ""}`
  }
  if (status.state === "stopped") {
    return status.signals?.stoppedAt == null
      ? "stopped"
      : `stopped at ${new Date(status.signals.stoppedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`
  }
  return status.doing
}

function resolveChipStatus({
  projected,
  task,
  startupPrompt,
  observedCount,
  hasTurn,
  openNeeds,
  run,
  now,
}: {
  projected: TaskDetail
  task: TaskDetail
  startupPrompt: Parameters<typeof shellStatus>[0]["startupPrompt"]
  observedCount: number | undefined
  hasTurn: boolean
  openNeeds: number
  run: ObservedRun | undefined
  now: number
}): AgentStatus {
  if (task.archived) {
    return {
      agent: agentIdOf(projected),
      state: "step-done",
      doing: "Archived",
      signals: null,
      since: null,
      lastActivity: null,
      openItems: 0,
      blocked: false,
      resume: null,
    }
  }
  const openItems =
    observedCount === undefined || hasTurn
      ? projected.openItems
      : Math.max(0, observedCount - openNeeds)
  const reported = observedStatus(
    shellStatus(
      {
        ...projected,
        ...(startupPrompt !== undefined ? { startupPrompt } : {}),
        openItems,
      },
      now,
    ),
    projected.stopped === undefined ? run : undefined,
    task.stage === "verify",
  )
  // The build's lead ended its turn in its own chat with nothing running: the person's move, as
  // the sidebar row and Home say ("Open <agent>"), so the chip wears the amber mark, not the spinner.
  if ((reported.state === "working" || reported.state === "quiet") && asksInChat(projected, now)) {
    return {
      ...reported,
      state: "waits-for-you",
      blocked: true,
      doing: `open ${agentName(agentIdOf(projected))}`,
    }
  }
  return reported
}

type AgentOptions = {
  api?: Api | undefined
  /** The session this page watches, where the page knows it. */
  observedRun?: ObservedRun | undefined
  /** The panel is open and counts seconds. */
  watched?: boolean
}

const NO_RUNS: readonly RunWindow[] = []

/**
 * The server's count of what waits adds up what the page already holds: the task's open items, the
 * agent's open needs and its question, and the question batch on disk, which a file event moves. A sign
 * of life changes none of them, so it does not read the count again, and while files keep changing it is
 * read at the calm pace.
 */
function useOpenCount(task: TaskDetail, api: Api, openNeeds: number): number | undefined {
  const files = useEventCount("slow")
  const observed = useQuery(
    () =>
      api === defaultApi
        ? interactionApi
            .taskRoute<{ shell: ShellSnapshot }>(task.id, "shell", "status")
            .then((reply) => ({ ...reply, taskId: task.id }))
        : Promise.resolve(null),
    [api, task.id, task.openItems, openNeeds, task.live?.question?.number ?? 0, files],
  )
  return observed.data?.taskId === task.id ? observed.data.shell.status?.openItems : undefined
}

/** The agent's state as its button shows it. */
export type AgentState = "idle" | "working" | "waits" | "paused" | "stopped" | "nobody"

const SHOWN: Record<AgentStatus["state"], AgentState> = {
  working: "working",
  quiet: "idle",
  "step-done": "idle",
  stopped: "stopped",
  "waits-for-you": "waits",
}

/** Held by its plan limit it asks for nothing and goes on by itself. */
const shownState = ({ state, signals }: AgentStatus): AgentState =>
  state === "waits-for-you" && signals?.limit != null ? "paused" : SHOWN[state]

export function useAgentStatus(
  task: TaskDetail,
  { api = defaultApi, observedRun, watched = false }: AgentOptions = {},
) {
  const turn = useTurnSnapshot(task.id)
  const projected = useTurnTask(task)
  const now = useNow(task.stage !== "shipped" && !task.archived, watched ? 1000 : 5000)
  // The agent waits on its own start-up question (trust this folder, …): the same signal as the
  // card on the task page and in the Agent tab.
  const runs = useOptionalRuns()?.runs ?? NO_RUNS
  const startupPrompt = task.archived ? undefined : startupRunFor(runs, task.id)?.startupPrompt
  const waitingRun = task.archived ? undefined : permissionRunFor(runs, task.id)
  const openNeeds = task.live?.needs.filter((n) => n.state === "open").length ?? 0
  const observedCount = useOpenCount(task, api, openNeeds)
  const status = resolveChipStatus({
    projected,
    task,
    startupPrompt,
    observedCount,
    hasTurn: turn !== null,
    openNeeds,
    run:
      waitingRun ??
      observedRun ??
      (startupPrompt === undefined ? startingRun(projected, runs) : undefined),
    now,
  })
  const nobody =
    status.state === "working" && observedRun === undefined && nobodyWorks(projected, runs)
  const words = nobody ? NO_AGENT_WORDS : chipAriaWords(status, now)
  const shell: ShellSnapshot = {
    status: nobody ? { ...status, doing: words } : status,
    signals: status.signals,
    agents: backgroundAgents(task, now),
    steps: [],
    nextForYou: null,
  }
  return {
    now,
    shell,
    nobody,
    words,
    agent: nobody ? null : status.agent,
    name: nobody ? "No agent" : agentName(status.agent),
    state: nobody ? ("nobody" as const) : shownState(status),
  }
}

export type AgentNow = ReturnType<typeof useAgentStatus>
