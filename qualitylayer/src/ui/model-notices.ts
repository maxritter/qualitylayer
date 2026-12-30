import type { NeedItem } from "../core/needs.ts"
import type { TaskSummary } from "./api.ts"
import {
  agentInfo,
  agentWaiting,
  decidedGate,
  isClosed,
  pendingGate,
  resumeCommand,
} from "./model-core.ts"
import { agentMissing, askingYou, needsYou } from "./model-lists.ts"
import { docWords } from "./model-views.ts"
import { finalApproved } from "./shell/lines.ts"

export type Notice = {
  key: string
  taskId: string
  view: string | null
  text: string
  at: number
  tone: "you" | "bad"
  command?: string
  comments?: boolean
}

export const NOTHING_TO_LOOK_AT = (words: string) =>
  `Nothing needs a closer look; read ${words} and approve.`

type NoticeInput = Omit<Notice, "key" | "taskId" | "task" | "at" | "tone"> & {
  tone?: Notice["tone"]
  id: string
  at?: number
}

function primaryTaskNotice(t: TaskSummary, at: number): NoticeInput | null {
  const pending = pendingGate(t)
  const items = t.openItems ?? 0
  if (pending !== null) {
    if (items !== 0) return null
    return {
      id: `${pending}|${t.gate?.opened ?? 0}`,
      view: pending === "final" ? "verify" : pending,
      text: NOTHING_TO_LOOK_AT(
        pending === "final" ? "the change" : (docWords(pending) ?? "the document"),
      ),
      at: t.gate?.opened ?? at,
    }
  }
  if (decidedGate(t) !== null && !agentWaiting(t) && !finalApproved(t)) {
    return {
      id: `continue|${t.gate?.opened ?? 0}`,
      view: null,
      text: "Decided; tell your agent to continue",
      command: resumeCommand(t),
    }
  }
  if (t.action === "implement") {
    return { id: "implement", view: "implement", text: "The Plan is approved. Start Implement." }
  }
  return askingYou(t) && items === 0 && t.handedBack === undefined
    ? { id: "asking", view: null, text: `${agentInfo(t.session?.agent).name} asks you in the chat` }
    : null
}

function toNotice(t: TaskSummary, at: number, n: NoticeInput): Notice {
  return {
    key: `${t.id}|${n.id}`,
    taskId: t.id,
    view: n.view,
    text: n.text,
    at: n.at ?? at,
    tone: n.tone ?? "you",
    ...(n.command !== undefined ? { command: n.command } : {}),
    ...(n.comments === true ? { comments: true } : {}),
  }
}

export function notices(tasks: TaskSummary[]): Notice[] {
  const out: Notice[] = []
  for (const t of tasks) {
    if (isClosed(t)) continue
    const at = t.waitingSince ?? t.session?.since ?? t.created
    const primary = primaryTaskNotice(t, at)
    if (primary !== null) out.push(toNotice(t, at, primary))
    if (agentMissing(t) && !finalApproved(t)) {
      out.push(
        toNotice(t, at, {
          id: "no-agent",
          view: null,
          text: "No agent is attached. Open a session and type the command to go on.",
          command: resumeCommand(t),
        }),
      )
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

export type NeedsGroup = {
  task: TaskSummary
  items: NeedItem[]
  notices: Notice[]
  since: number
}

export function homeNeeds(tasks: TaskSummary[], now = Date.now()): NeedsGroup[] {
  const waiting = tasks.filter((t) => needsYou(t, now))
  const all = notices(waiting)
  return waiting
    .map((task): NeedsGroup => {
      const mine = all.filter((n) => n.taskId === task.id)
      const items = (task.needs ?? []).filter((i) => i.state === "open" || i.state === "chosen")
      const began = [task.waitingSince, task.gate?.opened, ...mine.map((n) => n.at)].filter(
        (v): v is number => typeof v === "number" && v > 0,
      )
      return {
        task,
        items,
        notices: mine,
        since: began.length > 0 ? Math.min(...began) : task.created,
      }
    })
    .filter((g) => g.items.length > 0 || g.notices.length > 0)
    .sort((a, b) => a.since - b.since)
}
