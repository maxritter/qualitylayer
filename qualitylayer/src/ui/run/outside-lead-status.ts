import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { NAMES } from "../../core/docs/names.ts"
import { FLOW_STEPS, flowStepOf } from "../../core/flow.ts"
import { shellStatus } from "../../core/interaction-shell/status.ts"
import { agoShort, livenessOf } from "../../core/live/liveness.ts"
import { approvedThere, askedThere } from "../../core/task/asked-there.ts"
import type { TaskDetail } from "../api.ts"
import { verifyPause } from "../shell/VerifyActivity.tsx"
import { taskApprovalReady } from "./approval-ready.ts"

export type OutsideLeadRecord = NonNullable<TaskDetail["outside"]>

/** A stage's step name: a shipped task stands on Verify, a stage outside the three keeps its own word. */
export const stepLabel = (stage: string): string =>
  FLOW_STEPS.find((step) => step.id === flowStepOf(stage))?.label ?? stage

export const formatOutsideClock = (at: number) =>
  new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false })

/** The agent's name in the person's words. */
export const agentWord = (agent: string | null | undefined): string =>
  agent && isNativeAgent(agent) ? AGENT_NAMES[agent] : "Your agent"

/** A workflow decision in the App does not move the session that prepared it. */
export const outsideApprovalReady = (task: TaskDetail) =>
  task.outside ? taskApprovalReady(task) : null

/** Whether the outside session waits at a question or a gate in its window. */
export function outsideAsks(task: TaskDetail): boolean {
  if (task.outside === undefined) return false
  if (task.stage !== "chat") return shellStatus(task).state === "waits-for-you"
  const ask = task.live?.signals?.ask
  return task.question != null || (ask?.alive === true && ask.waiting)
}

/**
 * The way the person chose to build with the approval, from the task's start record (`where: "here"`
 * and optionally `compact`): the three ways in the words of the approved design. Null before the Plan
 * is approved or once the planner has moved on to Implement.
 */
export function approvedWay(task: TaskDetail, lead: OutsideLeadRecord) {
  const gate = task.gate
  if (
    lead.phase !== "planning" ||
    task.stage !== "plan" ||
    gate?.target !== NAMES.plan ||
    gate.decision !== "approved"
  ) {
    return null
  }
  const name = agentWord(lead.agent)
  const route = task.start?.route === true ? task.start : undefined
  if (route?.where === "here" && route.compact === true) {
    return {
      kind: "waiting" as const,
      word: "Approved · build here, from the Plan",
      line: `Building directly in ${name}.`,
      lead: `The Plan is approved. ${name} starts building directly from the Plan’s files.`,
    }
  }
  if (route?.where === "here") {
    return {
      kind: "working" as const,
      word: "Approved · keeping this conversation",
      line: "The same conversation builds it next.",
      lead: `The Plan is approved. ${name} builds it in the same conversation.`,
    }
  }
  return {
    kind: "waiting" as const,
    word: `Approved · ${name} shows the ways to build, outside the App`,
    line: "Build here, from the Plan · Keep this conversation · Another session or agent",
    lead: `The Plan is approved. ${name} asks you where to build, outside the App.`,
  }
}

type Life = ReturnType<typeof livenessOf> | { state: "none" }

function outsideWaitingStatus(
  task: TaskDetail,
  name: string,
  life: Life,
  now: number,
  nativeQuestion: boolean,
) {
  const verifying = task.stage === "verify"
  const chat = task.stage === "chat"
  if ((verifying || chat) && life.state === "permission") {
    return {
      kind: "waiting" as const,
      word: "Permission needed",
      line: `Allow or refuse it in ${name}'s own window.`,
    }
  }
  const outsideTurn = !verifying && !chat && life.state === "turn-end"
  const waits = chat
    ? nativeQuestion || outsideAsks(task)
    : shellStatus(task, now).state === "waits-for-you"
  if (!outsideTurn && life.state !== "permission" && !waits) return null
  const asked = task.live?.question?.text
  const requestedAt = life.state === "turn-end" || life.state === "permission" ? life.at : null
  const here = task.question != null && !askedThere(task, [task.question], task.live?.signals, now)
  const continuation = here ? "Answer it on this page." : "Answer it there, or continue it here."
  return {
    kind: "waiting" as const,
    word: asked ? `${name} asks: ${asked}` : `${name} waits for you outside the App`,
    line:
      requestedAt === null
        ? continuation
        : `Since ${formatOutsideClock(requestedAt)}. ${continuation}`,
  }
}

function outsideQuietStatus(task: TaskDetail, life: Life, now: number) {
  if (task.stage === "chat" && life.state === "turn-end") {
    return { kind: "quiet" as const, word: "No active turn", line: "" }
  }
  const pause = verifyPause(task, now)
  if (pause) return { kind: "quiet" as const, word: pause.title, line: pause.detail }
  if (life.state !== "quiet") return null
  return {
    kind: "quiet" as const,
    word: `Quiet for ${agoShort(life.quietFor)}`,
    line: life.last ? `Last: ${life.last.words}` : "",
  }
}

/** Where its live signals put the outside session: its mark, its words, one line under them. */
export function outsideStatusOf(
  task: TaskDetail,
  lead: OutsideLeadRecord,
  now: number,
  nativeQuestion: boolean,
) {
  const name = agentWord(lead.agent)
  const approval = outsideApprovalReady(task)
  if (approval) {
    const there = approvedThere(task, task.live?.signals, now)
    return {
      kind: "waiting" as const,
      word: approval === "Plan" ? "The Plan waits for you" : "The result waits for you",
      line: there
        ? `Approve it in ${name}. The page to read is here.`
        : `Approve it on this page. ${name} goes on from there.`,
    }
  }
  const approved = approvedWay(task, lead)
  if (approved) return approved
  const signals = task.live?.signals ?? null
  const life: Life = signals !== null ? livenessOf(signals, now) : { state: "none" }
  if (life.state === "stopped") {
    return {
      kind: "stopped" as const,
      word: `Stopped at ${formatOutsideClock(life.at)}`,
      line: "The work so far is kept.",
    }
  }
  const idle =
    outsideWaitingStatus(task, name, life, now, nativeQuestion) ??
    outsideQuietStatus(task, life, now)
  if (idle) return idle
  const last = life.state === "working" ? life.last : null
  const tool = signals?.tool ?? null
  const detail = tool
    ? `${tool.words} · ${agoShort(now - tool.at)} ago`
    : last
      ? `${last.words.replace(/^tool hook: /, "")} · ${agoShort(now - last.at)} ago`
      : ""
  return { kind: "working" as const, word: "Working", line: detail }
}

export function isOutsideResumable(
  task: TaskDetail,
  lead: OutsideLeadRecord,
  canStart: boolean,
): boolean {
  if (!canStart || lead.sessionId === null) return false
  if (lead.phase !== "building" && task.type !== "chat" && task.type !== "review") return false
  return lead.agent !== null && isNativeAgent(lead.agent)
}
