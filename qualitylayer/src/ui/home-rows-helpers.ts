import { questionsBeforeApproval } from "../core/interaction-shell/attention.ts"
import {
  agentIdOf,
  asksInChat,
  doingWords,
  liveRow,
  shellStatus,
} from "../core/interaction-shell/status.ts"
import { livenessOf } from "../core/live/liveness.ts"
import type { TaskSummary } from "./api.ts"
import { leadWords, type OwnWords, ownActionWords } from "./home-rows-action.ts"
import { agentInfo, type ForYouItem, type NeedsGroup } from "./model.ts"
import { outsideAction, outsideSub } from "./outside-home.ts"
import { openLine, statusWords } from "./shell/lines.ts"
import { needsLine } from "./sidebar/needs-line.ts"

/** A time already gone, rounded down: 61 minutes is "1 h", never "2 h". */
export function elapsedWords(ms: number): string {
  const minutes = Math.max(1, Math.floor(ms / 60_000))
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`
}

export function agentOf(task: TaskSummary): { id: string | null; name: string } {
  const id = agentIdOf(task)
  return { id, name: agentInfo(id ?? undefined).name }
}

/** What Home asks of the person for an open shipped task. */
function openMove(task: TaskSummary): string {
  if (task.holdsPart) return "Create pull request"
  return task.pullRequest !== undefined ? "Open the pull request" : "Open the task"
}

/** The pull request line with its number and without "open", which the chip and the list already say. */
function prWords(task: TaskSummary, line: string): string {
  const number = task.pullRequest?.number
  const named =
    number === undefined ? line : line.replace("Pull request", `Pull request #${number}`)
  return named.replace(" · open", "")
}

function ownLiveWords(task: TaskSummary, waits: string | undefined, now: number): OwnWords | null {
  const live = liveRow(task, now)
  const oneStep = task.type === "chat" || task.type === "review"
  // What holds the agent comes before an approval's words, as on the sidebar row. A question of the
  // task's own is answered in the App, so it keeps its own move.
  const signals = task.live?.signals ?? null
  const permission = signals !== null && livenessOf(signals, now).state === "permission"
  if (live?.state === "needs" && (permission || questionsBeforeApproval(task) === 0))
    return {
      move: `Answer ${agentOf(task).name}`,
      work: oneStep ? live.line : needsLine(live).replace(/^Needs you · /, ""),
      note: waits,
    }
  if (oneStep && live?.state === "stopped-early") {
    return {
      move: "Continue",
      work: "Its process ended while working",
      note: "Stopped early · work kept",
    }
  }
  return null
}

function ownImmediateWords(
  item: ForYouItem,
  task: TaskSummary,
  status: ReturnType<typeof shellStatus>,
  waits: string | undefined,
  now: number,
): OwnWords | null {
  if (item.agentIssue) return { move: "Open the agent", work: item.agentIssue.reason, note: waits }
  if (status.signals?.limit != null) {
    return {
      move: status.doing,
      work: `${agentOf(task).name} hit its usage limit`,
      note: waits,
    }
  }
  const liveWords = ownLiveWords(task, waits, now)
  if (liveWords !== null) return liveWords
  if (asksInChat(task, now))
    return { move: `Open ${agentOf(task).name}`, work: doingWords(task, now), note: waits }
  return null
}

function ownFallbackWords(
  task: TaskSummary,
  waits: string | undefined,
  now: number,
  building: boolean,
): OwnWords {
  const current = building && task.action === "implement" ? { ...task, action: null } : task
  const currentStatus = shellStatus(current, now)
  if (currentStatus.state === "stopped" && liveRow(task, now)?.state === "stopped-early")
    return { move: "Continue", work: doingWords(task, now), note: "Stopped early · work kept" }
  if (currentStatus.state === "stopped") {
    return {
      move: `Continue ${agentInfo(agentIdOf(task) ?? undefined).name}`,
      work: leadWords(task, currentStatus, now),
      note: waits,
    }
  }
  return { move: "Open the task", work: statusWords(current, currentStatus), note: waits }
}

/** The move and the status line of one of the member's own tasks that waits on them. */
export function ownWords(
  item: ForYouItem,
  task: TaskSummary,
  group: NeedsGroup | undefined,
  now: number,
  building: boolean,
): OwnWords {
  const status = shellStatus(task, now)
  const waits = item.since > 0 ? elapsedWords(now - item.since) : undefined
  const immediate = ownImmediateWords(item, task, status, waits, now)
  if (immediate !== null) return immediate
  const outside = outsideAction(task, now)
  if (outside !== null)
    return { move: `${outside} in your own agent`, work: status.doing, note: outsideSub(task) }
  const pullRequest = openLine(task)
  if (pullRequest !== null)
    return { move: openMove(task), work: prWords(task, pullRequest), note: waits }
  const action = ownActionWords({ task, status, group, waits, now, building })
  if (action !== null) return action
  return ownFallbackWords(task, waits, now, building)
}
