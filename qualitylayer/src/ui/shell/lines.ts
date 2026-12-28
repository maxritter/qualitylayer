// The words Home and the sidebar say under a task's name: the step, then what is asked of the person
// in the step's own terms. A task that waits in the Plan counts its questions; while the build goes on and a need waits, it names the one thing only the person can
// set. A shipped task whose pull request is open says what the pull request holds ("Pull request ·
// 2 threads, 1 check failing"), and one that was merged says so. Everything else is the shared
// status's own words (`shellStatus`).

import { questionsBeforeApproval } from "../../core/interaction-shell/attention.ts"
import { openNeeds, unattended } from "../../core/interaction-shell/status.ts"
import type { AgentStatus } from "../../interaction/contracts.ts"
import type { TaskSummary } from "../api.ts"
import { openLine } from "./landing-words.ts"

export {
  finalApproved,
  landingOf,
  landingWaits,
  openWaits,
  pendingHead,
  prOpen,
  prWaits,
  pushWaits,
  sinceOutsidePullRequest,
  staysOpen,
  unlanded,
} from "./landing-state.ts"
export {
  landedWords,
  landingHeader,
  landingLine,
  openLine,
  openMove,
  pullRequestChip,
  pullRequestLine,
  shippedWord,
  standingWords,
} from "./landing-words.ts"

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

export function historyAt(
  task: Pick<TaskSummary, "archived" | "archivedAt" | "closing" | "created">,
): number {
  if (task.archived && task.archivedAt !== undefined) return task.archivedAt
  const shipped = Date.parse(task.closing?.shipped ?? "")
  return Number.isNaN(shipped) ? task.created : shipped
}

/**
 * "2 questions" while the Plan's questions are open, else null. They come before what is known of
 * the agent (quiet, stopped, not identified), because only the person can answer them.
 */
export function questionWords(task: TaskSummary, status: AgentStatus): string | null {
  // Held by its plan limit: the agent asks and does nothing until it resets.
  if (task.archived || status.signals?.limit != null) return null
  // At an approval only a real question counts: the approval itself is one of the open items.
  const atApproval =
    task.action === "final" ||
    (task.gate !== null && !task.gate.settled && task.gate.decision === "pending")
  if (atApproval) {
    const asked = questionsBeforeApproval(task)
    return asked > 0 ? plural(asked, "question", "questions") : null
  }
  if (task.stage !== "plan") return null
  // A stopped agent's count also holds the move it left behind, which is not a question.
  const listed = status.state === "stopped" ? (task.openItems ?? 0) : status.openItems
  const open = task.questionsOpen || listed
  return open > 0 ? plural(open, "question", "questions") : null
}

/** A task nobody works on: no agent's session or sign ever reached it. */
export const NO_AGENT_WORDS = "No agent is attached"

function activeStatusWords(task: TaskSummary, status: AgentStatus): string {
  const questions = questionWords(task, status)
  if (questions !== null) return questions
  if (status.state === "working" && unattended(task)) return NO_AGENT_WORDS
  if (status.state === "working" && task.action === "implement") return "start the build"
  const needs = openNeeds(task)
  if (status.state === "working" && task.stage === "implement" && needs > 0) {
    return `${plural(needs, "thing", "things")} only you can set`
  }
  return status.doing
}

export function statusWords(task: TaskSummary, status: AgentStatus): string {
  const pr = openLine(task)
  if (pr !== null) return pr
  // Held by its plan limit: the agent asks and does nothing until it resets.
  if (status.signals?.limit != null) return status.doing
  return activeStatusWords(task, status)
}
