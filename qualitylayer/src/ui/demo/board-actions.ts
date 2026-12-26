// The demo Board's actions: what each one changes, and its Activity line.

import type { BoardAction, BoardCard, BoardState } from "../../core/board/types.ts"
import type { TaskDetail } from "../api.ts"
import { editCard, moveCard } from "./board-card-edit.ts"
import { card } from "./board-data.ts"
import { linkedCard } from "./board-linked.ts"
import { DemoRefusal } from "./refusal.ts"

const DEMO_MOVES: Record<string, BoardCard["state"]> = {
  start: "scheduled",
  retry: "scheduled",
  withdraw: "idea",
  restore: "idea",
  archive: "archived",
}
const DEMO_VERBS: Record<string, string> = {
  create: "Created",
  edit: "Updated",
  link: "Linked context to",
  "archive-task": "Archived task",
  "restore-task": "Restored task",
  "delete-task": "Deleted task",
  "delete-idea": "Deleted idea",
  "link-task": "Linked workflow to",
  start: "Scheduled",
  retry: "Retried",
  withdraw: "Returned to Ideas",
  restore: "Restored",
  archive: "Archived",
  reorder: "Reordered",
}

/** Pause, resume, capture and dismiss change the board, not a card: the Activity line, or null. */
function boardWideOp(board: BoardState, action: BoardAction): string | null {
  if (action.op === "pause" || action.op === "resume") {
    board.paused = action.op === "pause"
    return board.paused ? "Paused new starts" : "Resumed planning"
  }
  if (action.op === "capture") {
    const body = action.text?.trim()
    if (!body) throw new DemoRefusal("feedback-empty")
    const source = action.source?.trim() || "Note"
    board.inbox.unshift({ id: `R-${board.revision + 3}`, source, text: body })
    return `Captured feedback from ${source}`
  }
  if (action.op === "dismiss") {
    const report = board.inbox.find((entry) => entry.id === action.id)
    if (!report) throw new DemoRefusal("feedback-moved")
    board.inbox = board.inbox.filter((entry) => entry.id !== report.id)
    return `Dismissed feedback ${report.id}`
  }
  return null
}

/** What an action needs from the demo session around the board. */
export type BoardSession = {
  project: string
  tasks(): readonly TaskDetail[]
  changeTask?: (id: string, op: string) => void
  /** Each archived card's state before it was archived, by project and card. */
  archived: Map<string, BoardCard["state"]>
}

export type BoardChange = { text: string; idea?: BoardCard }

const ownEntry = <T>(table: Record<string, T>, op: string): T | undefined =>
  Object.hasOwn(table, op) ? table[op] : undefined

/** The card the action names, by its task or its ID; a new one when it starts there. */
function cardFor(board: BoardState, action: BoardAction, session: BoardSession): BoardCard {
  const task =
    action.op === "link-task"
      ? session
          .tasks()
          .find((entry) => entry.id === action.ref && entry.project === session.project)
      : undefined
  const existing = board.cards.find((entry) =>
    task ? entry.task === task.id : entry.id === action.id,
  )
  if (existing) return existing
  const opensNew = !action.id && (action.op === "create" || action.op === "start")
  if (!task && !opensNew) throw new DemoRefusal("idea-unknown")
  const idea = card(board.revision + 24, task?.title ?? "", task ? linkedCard(task) : {})
  board.cards.push(idea)
  return idea
}

function deleteIdea(board: BoardState, idea: BoardCard) {
  if (idea.task || idea.state !== "archived") throw new DemoRefusal("delete-active")
  if (board.cards.some((entry) => entry.dependsOn === idea.id))
    throw new DemoRefusal("delete-linked")
  board.cards = board.cards.filter((entry) => entry !== idea)
  for (const entry of board.activity) if (entry.card === idea.id) delete entry.card
}

/** Archives, restores or deletes the workflow behind a card, and the card follows. */
function changeLinkedTask(idea: BoardCard, action: BoardAction, session: BoardSession) {
  if (!idea.task || idea.task !== action.ref) throw new DemoRefusal("workflow-unlinked")
  const { archived } = session
  const key = `${session.project}~${idea.id}`
  if (action.op === "archive-task") archived.set(key, idea.state)
  session.changeTask?.(idea.task, action.op)
  idea.state = action.op === "restore-task" ? (archived.get(key) ?? "active") : "archived"
  if (action.op === "delete-task") {
    delete idea.task
    delete idea.stage
    delete idea.status
  }
  if (action.op !== "archive-task") archived.delete(key)
}

const TASK_OPS = new Set(["archive-task", "restore-task", "delete-task"])

function cardChange(board: BoardState, action: BoardAction, session: BoardSession): BoardChange {
  const verb = ownEntry(DEMO_VERBS, action.op)
  if (!verb) throw new DemoRefusal("board-action")
  const idea = cardFor(board, action, session)
  if (action.op.startsWith("delete-") && action.confirm !== idea.id)
    throw new DemoRefusal("delete-unconfirmed")
  const tier = idea.priority
  if (action.op === "delete-idea") deleteIdea(board, idea)
  else if (TASK_OPS.has(action.op)) changeLinkedTask(idea, action, session)
  else editCard(board, idea, action)
  const state = ownEntry(DEMO_MOVES, action.op)
  if (state) idea.state = state
  if (state || action.op === "reorder") moveCard(board, idea, action.index)
  idea.updated = Date.now()
  const moved = action.op === "reorder" && idea.priority !== tier ? idea.priority : undefined
  const text = moved
    ? `Moved ${idea.id} to ${moved[0]?.toUpperCase()}${moved.slice(1)} · ${idea.title}`
    : `${verb} ${idea.id} · ${idea.title}`
  return { text, idea }
}

/** Changes the board as the action says. */
export function applyBoardAction(
  board: BoardState,
  action: BoardAction,
  session: BoardSession,
): BoardChange {
  const wide = boardWideOp(board, action)
  return wide === null ? cardChange(board, action, session) : { text: wide }
}

/** As the core does, repeated reorders of one card join into its newest Activity line. */
export function recordActivity(board: BoardState, action: BoardAction, change: BoardChange) {
  const { text, idea } = change
  const last = board.activity[0]
  const repeats = last?.text === text && last.actor === "You" && last.card === idea?.id
  if (action.op === "reorder" && repeats) board.activity.shift()
  board.activity.unshift({
    actor: "You",
    text,
    card: action.op === "delete-idea" ? undefined : idea?.id,
    at: Date.now(),
  })
}
