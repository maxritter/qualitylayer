// What the page says of a build that stands still: in which step, how much of it is done, and why. A
// reason nobody recorded is left out.

import { shellStatus } from "../../../core/interaction-shell/status.ts"
import { agentName } from "../../../core/live/liveness.ts"
import { stopWhy } from "../../../core/run/stop-why.ts"
import type { TaskDetail } from "../../api.ts"
import { clockWords } from "../progress/work-facts.ts"
import type { BuildView } from "./view.ts"
import { cardAt, doneCards } from "./view-read.ts"

export type StopLine = { title: string; words: string }

type Status = ReturnType<typeof shellStatus>

function whyOf(task: TaskDetail, { signals }: Status, now: number): string | null {
  const limit = signals?.limit
  if (!limit) return stopWhy(task.stopped)
  if (limit.resumeAt != null) return `it goes on by itself at ${clockWords(limit.resumeAt, now)}`
  if (limit.resetsAt === null) return "it reached its usage limit"
  return `its usage limit resets at ${clockWords(limit.resetsAt, now)}`
}

export function stopLine(task: TaskDetail, view: BuildView, now: number): StopLine | null {
  const status = shellStatus(task, now)
  const limit = status.signals?.limit
  if (status.state !== "stopped" && !limit) return null
  const at = cardAt(view, "stopped")
  const verb = limit?.resumeAt == null ? "stopped" : "paused"
  const done =
    at === null ? null : `${doneCards(at.step.cards)} of ${at.step.cards.length} tasks done`
  const where = at === null ? "" : ` in step ${at.step.n}`
  return {
    title: `${agentName(status.agent)} ${verb}${where}`,
    words: [done, "work kept", whyOf(task, status, now)].filter(Boolean).join(" · "),
  }
}
