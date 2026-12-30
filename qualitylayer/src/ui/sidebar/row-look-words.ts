// The words of a task row: the line under its name, from the status the row was given.

import { doingWords } from "../../core/interaction-shell/status.ts"
import { agentName, agoShort } from "../../core/live/liveness.ts"
import type { AgentStatus } from "../../interaction/contracts.ts"
import type { TaskSummary } from "../api.ts"
import type { statusOf } from "../live-status.ts"
import { waitsThere } from "../outside-home.ts"
import { statusWords } from "../shell/lines.ts"
import type { RowGroup } from "./project-model.ts"

const ARCHIVED_WORDS = "Archived · restore when ready"

const EARLIER_WORDS = "Files only"

export type RowContext = {
  task: TaskSummary
  group: RowGroup
  interaction: boolean
  now: number
  status: ReturnType<typeof statusOf>
  shell: AgentStatus
  atWork: boolean
  prWords: string | null
  managed: string | undefined
  /** "2 questions" while the Plan's questions are open: they come before the agent's own state. */
  questions: string | null
}

/** What waits on the person is answered in the terminal where this task's agent runs. */
function inTerminal(
  words: string,
  { task, group, interaction, status, shell, now }: RowContext,
): string {
  if (!interaction || group !== "you" || !waitsThere(task, now)) return words
  // A plan limit is waited out, not answered.
  if (shell.signals?.limit != null) return words
  const awaiting = status.outside === true || shell.state === "waits-for-you"
  if (!awaiting) return words
  const there = agentName(shell.agent)
  return words === "waits for you" ? `waits in ${there}` : `${words} · ${there}`
}

/** The words that stand for the task before its own status speaks: archived, a pull request, a build window. */
function fixedWords(context: RowContext): string | undefined {
  // A task of the earlier workflow is never continued or restored: its files are all there is to open.
  if (context.task.earlier === true) return EARLIER_WORDS
  if (context.task.archived) return ARCHIVED_WORDS
  return context.prWords ?? context.managed
}

/** An agent that went quiet, or stopped, on the task. */
function restingWords(shell: AgentStatus, now: number): string {
  // A plan limit names its end, not how long it has been quiet.
  if (shell.state === "quiet" && shell.signals?.limit != null) return shell.doing
  if (shell.state === "quiet") return `Quiet ${agoShort(now - (shell.lastActivity ?? now))}`
  return `${agentName(shell.agent)} stopped · Continue`
}

export function subWords(context: RowContext): string {
  const fixed = fixedWords(context)
  if (fixed !== undefined) return fixed
  const { task, now, atWork, shell, interaction, status } = context
  if (!interaction) return status.row.words
  if (context.questions !== null) return inTerminal(context.questions, context)
  if (shell.state === "quiet" || shell.state === "stopped") return restingWords(shell, now)
  return atWork ? doingWords(task, now) : inTerminal(statusWords(task, shell), context)
}
