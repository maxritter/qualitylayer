// What an edit from the demo Board does to one card: its words, its place, its dependency and its context.

import { isNativeAgent } from "../../core/agents/ids.ts"
import type { BoardAction, BoardCard, BoardState } from "../../core/board/types.ts"
import { DemoRefusal } from "./refusal.ts"

/** The card waits for another one; a chain that comes back to it is refused. */
function dependOn(board: BoardState, idea: BoardCard, dependsOn: string | null) {
  const seen = new Set([idea.id])
  let next = dependsOn
  while (next) {
    if (seen.has(next)) throw new DemoRefusal("dependency-cycle")
    seen.add(next)
    next = board.cards.find((entry) => entry.id === next)?.dependsOn ?? null
  }
  idea.dependsOn = dependsOn ?? undefined
}

export function editCard(board: BoardState, idea: BoardCard, action: BoardAction) {
  if (action.title !== undefined) {
    if (!action.title.trim()) throw new DemoRefusal("idea-empty")
    idea.title = action.title.trim()
  }
  if (action.label !== undefined) idea.label = action.label?.trim() || undefined
  if (action.priority === "high" || action.priority === "normal" || action.priority === "low")
    idea.priority = action.priority
  if (isNativeAgent(action.agent)) idea.agent = action.agent
  if (action.dependsOn !== undefined) dependOn(board, idea, action.dependsOn)
  if (action.context)
    idea.context = action.op === "link" ? [...idea.context, ...action.context] : action.context
}

export function moveCard(board: BoardState, idea: BoardCard, index?: number) {
  board.cards = board.cards.filter((entry) => entry !== idea)
  const before =
    index === undefined
      ? undefined
      : board.cards.filter((entry) => entry.state === idea.state)[index]
  board.cards.splice(before ? board.cards.indexOf(before) : board.cards.length, 0, idea)
}
