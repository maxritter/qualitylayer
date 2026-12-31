// The demo Board's cards that stand for workflow tasks, and the saved plans a card can link.

import type { BoardCard, BoardContext, BoardState } from "../../core/board/types.ts"
import type { TaskDetail } from "../api.ts"
import { card } from "./board-data.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { shippedOn } from "./shipped-work.ts"

type NeighbourBoard = {
  idea: () => BoardCard
  waiting: { id: number; task: string; card: Partial<BoardCard> }
}

/**
 * What the board of each other project holds: an idea, and the task it links, the one Home lists as
 * waiting.
 */
const NEIGHBOURS: Record<string, NeighbourBoard> = {
  platform: {
    idea: () =>
      card(1, "Keep filters after sign-in", {
        updated: 23.5,
        context: [{ kind: "note", text: "Restore the last search." }],
      }),
    waiting: { id: 2, task: DEMO_TASK_ID, card: { agent: "claude-code", updated: 26 } },
  },
  web: {
    idea: () =>
      card(7, "Show rate limits in the docs", {
        updated: 25,
        context: [{ kind: "note", text: "Include the retry interval." }],
      }),
    waiting: { id: 6, task: "export", card: { agent: "claude-code", updated: 26 } },
  },
}

const WAITS_FOR: Record<string, string> = {
  review: "Review the Plan",
  final: "Review the change",
  implement: "Start the build",
}

const DOING: Record<string, string> = { plan: "Planning", verify: "Verifying" }

/** A linked card follows its task, as the core's workflow state does. */
function linkedState(task: TaskDetail): Partial<BoardCard> {
  const base = { task: task.id, stage: task.stage }
  if (task.stage === "shipped")
    return { ...base, ...shippedOn(0), state: "shipped", live: undefined }
  const live = { since: Math.max(task.gate?.opened ?? 0, task.session?.since ?? 0) }
  const waiting = WAITS_FOR[task.action ?? ""]
  if (waiting) return { ...base, live, state: "needs-you", status: waiting }
  return { ...base, live, state: "active", status: DOING[task.stage] ?? "Building" }
}

function cardState(task: TaskDetail): BoardCard["state"] {
  if (task.stage === "shipped") return "shipped"
  return task.gate || task.action ? "needs-you" : "active"
}

/** A new card for a workflow task linked from the Board. */
export const linkedCard = (task: TaskDetail): Partial<BoardCard> => ({
  task: task.id,
  stage: task.stage,
  agent: task.session?.agent ?? "codex",
  state: cardState(task),
})

/** Home's waiting tasks have their cards here too, so both list the same ones. */
export function addNeighbourCards(
  board: BoardState,
  project: string,
  tasks: readonly TaskDetail[],
) {
  const neighbour = NEIGHBOURS[project]
  if (!neighbour) return
  board.cards.push(neighbour.idea())
  const { waiting } = neighbour
  const linked = tasks.find((task) => task.id === waiting.task)
  if (linked)
    board.cards.push(card(waiting.id, linked.title, { ...linkedState(linked), ...waiting.card }))
}

/** Home's waiting card keeps following its task after a Board write stored the board. */
export function followWaitingTask(
  board: BoardState,
  project: string,
  tasks: readonly TaskDetail[],
) {
  const waiting = NEIGHBOURS[project]?.waiting
  const linked = waiting && tasks.find((task) => task.id === waiting.task)
  const own = linked && board.cards.find((entry) => entry.task === linked.id)
  if (own && own.state !== "archived") Object.assign(own, linkedState(linked))
}

/** The project's chats with a saved plan, as sources a card can link. */
export const planSources = (project: string, tasks: readonly TaskDetail[]): BoardContext[] =>
  tasks
    .filter(
      (task) =>
        task.project === project &&
        task.stage === "chat" &&
        task.docs.some((doc) => doc.name === "chat-plan.md" && doc.exists),
    )
    .map((task) => ({
      kind: "plan" as const,
      text: task.title,
      ref: task.id,
      section: "chat-plan.md",
    }))
