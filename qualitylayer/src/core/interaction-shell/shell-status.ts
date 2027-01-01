import type { AgentStatus } from "../../interaction/contracts.ts"
import { calm, type Liveness, lastSign, QUIET_TOOL_MS, turnOver } from "../live/liveness.ts"
import { beforeCall, wakesItself } from "../stop/drawing.ts"
import {
  type ShellBase,
  type ShellTask,
  settledStatus,
  stoppedOrLimitedStatus,
} from "./shell-standstill.ts"
import {
  agentIdOf,
  agentLiveness,
  autonomousTask,
  awaitsApproval,
  doingWords,
  PLAN_UNWRITTEN,
  partsGoOn,
  planUnwritten,
  runningHelpers,
  stoppedResume,
} from "./status-helpers.ts"

export const SHELL_QUIET_MS = 2 * 60_000
export const SHELL_GUIDANCE_MS = 15 * 60_000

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
  if (helperCount > 0 || partsGoOn(task)) return { ...base, state: "working", doing }
  // A Chat and a review are one step: when the agent's turn is over, nothing runs in them. In Verify a
  // command of its own may, whose end starts the next turn.
  const over = task.stage === "chat" || (verifying && !wakesItself(task))
  if (over && life === "turn-end") {
    return { ...base, state: "quiet", blocked: false, doing: "No active turn" }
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

/** Nobody is at work, and an open approval or a question is all it waits for. */
function turnAsks(task: ShellTask, life: Liveness["state"] | null, question: unknown): boolean {
  // Whether the agent still runs, has ended or went quiet.
  if ((life === "turn-end" || life === "quiet") && awaitsApproval(task)) return true
  // It asked and has nothing else to do: its turn is over, or it runs the command that waits.
  const waits = task.live?.signals?.tool?.waits === "answer"
  return question != null && (life === "turn-end" || waits)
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
  const verifying = task.stage === "verify"
  const outsideChat = task.stage === "chat" && task.outside !== undefined
  const helpers = runningHelpers(task, now)
  // Outside workflow steps can wait after a turn. An ordinary Chat needs an actual question.
  const outsideTurn = isOutsideTurnEnd(task, verifying, outsideChat, helpers.length, life)
  const independent = signals?.tool != null && signals.tool.at > (task.session?.heartbeat ?? 0)
  const verifyQuestion = verifying && (question != null || task.action === "final")
  const turnWaits = permission || outsideTurn || turnAsks(task, life, question)
  const chatQuestion = outsideChat && (question != null || ask)
  const needsPerson = turnWaits || verifyQuestion || chatQuestion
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
  const done = settledStatus(task, base, ask)
  if (done !== null) return done
  // A saved review is finished: that its agent's session was closed since is no stop.
  const over = signals !== null && turnOver(signals)
  const idle = !blocked && helpers.length === 0 && task.stopped === undefined
  if (task.reviewReady === true && idle && over)
    return { ...base, state: "quiet", doing: "Reviewed" }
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
