import type { AgentStatus } from "../../interaction/contracts.ts"
import {
  agentName,
  calm,
  type Liveness,
  type LiveSignals,
  lastSign,
  QUIET_TOOL_MS,
} from "../live/liveness.ts"
import { STARTUP_PROMPT_LINES, type StartupPrompt } from "../run/startup-prompt.ts"
import { beforeCall } from "../stop/drawing.ts"
import { buildsNextLine } from "../task/builds-next.ts"
import {
  agentIdOf,
  agentLiveness,
  autonomousTask,
  awaitsApproval,
  doingWords,
  invokeOf,
  limitWords,
  PLAN_UNWRITTEN,
  planUnwritten,
  runningHelpers,
  type StatusInput,
  stoppedResume,
  workEnded,
} from "./status-helpers.ts"

export const SHELL_QUIET_MS = 2 * 60_000
export const SHELL_GUIDANCE_MS = 15 * 60_000

type ShellTask = StatusInput & { startupPrompt?: StartupPrompt }

type ShellBase = Omit<AgentStatus, "state" | "doing">

function computeOpenItems(task: ShellTask, autonomous: boolean, question: unknown): number {
  if (autonomous) {
    if (question != null || task.action === "implement") return 1
    return 0
  }
  const plannerReview = task.stage === "plan" && task.gate?.locked && !question && !task.openItems
  const liveNeeds = task.live?.needs.filter((n) => n.state === "open").length ?? 0
  const pendingNeeds = task.openItems ?? task.needs?.filter((n) => n.state !== "chosen").length ?? 0
  const hasActionOrQuestion = (task.action !== null && !plannerReview) || question != null
  return liveNeeds + Math.max(pendingNeeds, hasActionOrQuestion ? 1 : 0)
}

function isOutsideTurnEnd(
  task: ShellTask,
  verifying: boolean,
  outsideChat: boolean,
  helperCount: number,
  life: Liveness["state"] | null,
): boolean {
  if (verifying || outsideChat || task.outside === undefined) return false
  return helperCount === 0 && life === "turn-end"
}

function terminalStatus(task: ShellTask, base: ShellBase, ask: boolean): AgentStatus | null {
  if (task.archived) {
    return { ...base, state: "step-done", doing: "Archived", openItems: 0, blocked: false }
  }
  if (workEnded(task)) {
    // A review factory reads someone's pull request and ships nothing of its own.
    const finished = task.factory?.kind === "review" ? "Reviewed" : "Shipped"
    return {
      ...base,
      openItems: 0,
      blocked: false,
      state: "step-done",
      doing: task.stage === "shipped" ? finished : "Closed",
    }
  }
  // The agent waits on its own start-up question (trust this folder, …), which only its terminal shows.
  if (task.startupPrompt !== undefined) {
    return {
      ...base,
      blocked: true,
      state: "waits-for-you",
      doing: STARTUP_PROMPT_LINES[task.startupPrompt],
    }
  }
  // A factory's own stage waits at its gate: the person decides on that stage's page.
  if (task.factory?.gate) {
    return {
      ...base,
      openItems: Math.max(base.openItems, 1),
      blocked: true,
      state: "waits-for-you",
      doing: `${task.factory.stageLabel ?? "The stage"} · your decision`,
    }
  }
  if (task.action === "implement" && !ask) {
    return {
      ...base,
      state: "step-done",
      // Approved for its own outside session: who builds next, as the Implement header says it.
      doing:
        buildsNextLine(
          task.start,
          (agent) => (agent === "other" || agent === "" ? "your agent" : agentName(agent)),
          task.gate?.decided,
        ) ?? "Plan approved · choose how to implement",
      resume: `${invokeOf(base.agent)} implement ${task.slug}`,
    }
  }
  return null
}

function stoppedOrLimitedStatus(params: {
  task: ShellTask
  base: ShellBase
  life: Liveness["state"] | null
  signals: LiveSignals | null
  verifying: boolean
  verifyIntervention: boolean
  resume: string
  now: number
}): AgentStatus | null {
  const { task, base, life, signals, verifying, verifyIntervention, resume, now } = params
  if (task.stopped !== undefined && !verifyIntervention) {
    return { ...base, state: "stopped", doing: `${agentName(base.agent)} stopped`, resume: null }
  }
  if (life === "stopped") {
    return { ...base, state: "stopped", doing: `${agentName(base.agent)} stopped`, resume }
  }
  // Held by the agent's plan limit: nothing runs until it resets, so no spinner. With a resume
  // planned QualityLayer goes on by itself; without one the person continues the session.
  if (signals?.limit != null && !verifyIntervention) {
    return {
      ...base,
      state: verifying ? "quiet" : "waits-for-you",
      blocked: !verifying,
      doing: limitWords(signals.limit, now).row,
      resume: signals.limit.resumeAt != null ? null : resume,
    }
  }
  return null
}

function activeStatus(params: {
  task: ShellTask
  base: ShellBase
  helperCount: number
  verifying: boolean
  life: Liveness["state"] | null
  now: number
}): AgentStatus {
  const { task, base, helperCount, verifying, life, now } = params
  const doing = doingWords(task, now)
  if (helperCount > 0) return { ...base, state: "working", doing }
  // A Chat and a review are one step: when the agent's turn is over, nothing runs in them.
  if ((verifying || task.stage === "chat") && life === "turn-end") {
    const over = task.reviewReady === true ? "Reviewed" : "No active turn"
    return { ...base, state: "quiet", blocked: false, doing: over }
  }
  const quietAfter =
    base.signals?.modelWaiting === true || base.signals?.tool != null
      ? QUIET_TOOL_MS
      : SHELL_QUIET_MS
  if (base.lastActivity !== null && now - base.lastActivity >= quietAfter) {
    return { ...base, state: "quiet", doing }
  }
  return { ...base, state: "working", doing }
}

/** One signal projection shared by Home, navigation and the task header. */
export function shellStatus(current: ShellTask, now = Date.now()): AgentStatus {
  const task = beforeCall(current, now)
  const signals = calm(task.live?.signals ?? null)
  const last = signals === null ? null : lastSign(signals)
  const lastActivity = last?.at ?? task.session?.heartbeat ?? null
  const question = task.question === undefined ? task.live?.question : task.question
  const openItems = computeOpenItems(task, autonomousTask(task), question)
  const ask = signals?.ask?.alive === true && signals.ask.waiting
  const life = signals === null ? null : agentLiveness(task, signals, now).state
  const permission = life === "permission"
  // Nobody is at work and the approval is open, whether the agent still runs or has ended.
  const approval = life === "turn-end" && awaitsApproval(task)
  const verifying = task.stage === "verify"
  const outsideChat = task.stage === "chat" && task.outside !== undefined
  const helpers = runningHelpers(task, now)
  // Outside workflow steps can wait after a turn. An ordinary Chat needs an actual question.
  const outsideTurn = isOutsideTurnEnd(task, verifying, outsideChat, helpers.length, life)
  const independent = signals?.tool != null && signals.tool.at > (task.session?.heartbeat ?? 0)
  const verifyQuestion = verifying && (question != null || task.action === "final")
  const needsPerson =
    permission ||
    approval ||
    verifyQuestion ||
    outsideTurn ||
    (outsideChat && (question != null || ask))
  const blocked = needsPerson || ask || (task.session?.state === "waiting" && !independent)
  const base: ShellBase = {
    agent: agentIdOf(task),
    since: task.session?.since ?? null,
    lastActivity,
    openItems,
    blocked,
    signals,
    resume: null,
  }
  const done = terminalStatus(task, base, ask)
  if (done !== null) return done
  const paused = stoppedOrLimitedStatus({
    task,
    base,
    life,
    signals,
    verifying,
    verifyIntervention: verifying && (verifyQuestion || permission),
    resume: stoppedResume(task),
    now,
  })
  if (paused !== null) return paused
  if (needsPerson || (blocked && openItems > 0)) {
    const doing = planUnwritten(task) && question == null ? PLAN_UNWRITTEN : "waits for you"
    return { ...base, state: "waits-for-you", doing }
  }
  return activeStatus({
    task,
    base,
    helperCount: helpers.length,
    verifying,
    life,
    now,
  })
}
