// The move and the status line a task's own state asks for: an open question, a gate, a finished
// change or a notice. home-rows-helpers.ts decides what comes before and after it.

import { questionsBeforeApproval } from "../core/interaction-shell/attention.ts"
import { doingWords, type shellStatus, unattended } from "../core/interaction-shell/status.ts"
import {
  movedOnWords,
  PLAN_UNWRITTEN,
  planUnwritten,
  reviewRechecking,
} from "../core/interaction-shell/status-helpers.ts"
import type { TaskSummary } from "./api.ts"
import type { NeedsGroup } from "./model.ts"
import { NO_AGENT_WORDS, questionWords } from "./shell/lines.ts"

export type OwnWords = { move: string; work: string; note?: string }

type ActionContext = {
  task: TaskSummary
  status: ReturnType<typeof shellStatus>
  group: NeedsGroup | undefined
  waits: string | undefined
  now: number
  building: boolean
}

/** What the agent does, or that it stopped or was never there. */
export function leadWords(
  task: TaskSummary,
  status: ReturnType<typeof shellStatus>,
  now: number,
): string {
  if (unattended(task)) return NO_AGENT_WORDS
  const doing = doingWords(task, now)
  return status.state === "stopped" ? `Stopped · ${doing}` : doing
}

/** The open questions, as their own move; null when none is open. */
function answerWords({ task, status, waits, now }: ActionContext): OwnWords | null {
  const questions = questionWords(task, status)
  if (questions === null) return null
  return { move: `Answer ${questions}`, work: leadWords(task, status, now), note: waits }
}

/** An open question locks the approval, so it comes before every gate's words. */
function lockedApprovalWords({ task }: ActionContext, answer: OwnWords | null): OwnWords | null {
  const gated = task.factory?.gate != null || task.action === "review" || task.action === "final"
  if (!gated || answer === null || questionsBeforeApproval(task) === 0) return null
  return { ...answer, work: "The approval waits for your answer" }
}

/** A factory's own stage waits at its gate (Reproduce's confirmation): the person decides there. */
function heldStageWords({ task, waits }: ActionContext): OwnWords | null {
  const held = task.factory?.gate
  if (!held) return null
  const stage = task.factory?.stageLabel ?? "the stage"
  const ask = held.prompt.split(/(?<=\.)\s/)[0]?.trim()
  return { move: `Review ${stage}`, work: ask || `${stage} waits for your decision`, note: waits }
}

function buildStartWords({ task, status, waits, building }: ActionContext): OwnWords | null {
  if (building || task.action !== "implement") return null
  const outside = task.start?.route === true && task.start.where === "here"
  if (outside) return { move: "Open the task", work: status.doing, note: waits }
  return {
    move: "Start the build",
    work: "Plan approved · nothing builds until you start it",
    note: waits,
  }
}

function planReviewWords({ task, waits }: ActionContext): OwnWords | null {
  if (task.action !== "review") return null
  if (planUnwritten(task)) return { move: "Ask for the Plan", work: PLAN_UNWRITTEN, note: waits }
  if (task.gate?.locked) return null
  return { move: "Review the Plan", work: "Complete · ready to approve", note: waits }
}

/** A finished change waits for the person: a verified build, or a saved review. */
function finishedWords({ task, waits, now }: ActionContext): OwnWords | null {
  if (task.action === "final") {
    const work = reviewRechecking(task)
      ? movedOnWords(task, now).replace(/^./, (first) => first.toUpperCase())
      : "Built and verified"
    return { move: "Review the change", work, note: waits }
  }
  return task.reviewReady === true ? { move: "Review ready", work: "Saved", note: waits } : null
}

/** What stands when nothing waits at a gate: the chat's question, an answer, no agent, or a notice. */
function openTaskWords(
  { task, group, waits }: ActionContext,
  answer: OwnWords | null,
): OwnWords | null {
  const open = (work: string): OwnWords => ({ move: "Open the task", work, note: waits })
  const inChat = group?.notices.find((n) => n.key.endsWith("|asking"))
  if (inChat) return open(inChat.text)
  if (answer !== null) return answer
  if (unattended(task)) return open(NO_AGENT_WORDS)
  const notice = group?.notices.find((n) => n.tone === "bad" || n.key.includes("no-agent"))
  return notice ? open(notice.text) : null
}

export function ownActionWords(context: ActionContext): OwnWords | null {
  const answer = answerWords(context)
  return (
    lockedApprovalWords(context, answer) ??
    heldStageWords(context) ??
    buildStartWords(context) ??
    planReviewWords(context) ??
    finishedWords(context) ??
    openTaskWords(context, answer)
  )
}
