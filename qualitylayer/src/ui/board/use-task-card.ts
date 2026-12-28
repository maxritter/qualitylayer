// The task's ideas on the Board: which card stands for it, and how to give it one.

import type { BoardCard } from "../../core/board/types.ts"
import { useBoard } from "./api.ts"
import { linksTo } from "./BoardLinks.tsx"

export type TaskCards = {
  cards: readonly Pick<BoardCard, "id" | "title">[]
  /** Puts the task on the Board and says on which card; absent until the Board was read. */
  add: (() => Promise<string | undefined>) | undefined
}

export function useTaskCards(project: string, task: string): TaskCards {
  const { board, act } = useBoard(project, true)
  const cards = board?.cards.filter((card) => linksTo(card, { task })) ?? []
  const revision = board?.revision
  const add = async () => {
    const next = await act({ op: "link-task", ref: task, revision })
    return next.cards.find((card) => linksTo(card, { task }))?.id
  }
  return { cards, add: board === undefined || board === null ? undefined : add }
}
