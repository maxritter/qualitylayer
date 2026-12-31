import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { boundSlug, sessionKey } from "../task/binding.ts"
import { isTerminal, loadTask } from "../task/store.ts"
import type { BoardCard, BoardState } from "./types.ts"
import { workflowState } from "./workflow-state.ts"

/** Who changes the Board; `task`: the task its agent session works on, or has just shipped. */
export type Actor = { name: string; task?: string }

const HOUR = 60 * 60 * 1000

/** The session's own task. One shipped within the hour counts: agents often note an idea last. */
export async function taskNow(ctx: Ctx, repo: RepoRef): Promise<string | undefined> {
  const key = sessionKey(ctx.env)
  const slug = ctx.env.get("QUALITYLAYER_TASK") || (key && boundSlug(ctx, repo.id, key))
  const task = slug ? await loadTask(ctx, repo, slug) : null
  if (!task || task.type === "chat") return undefined
  if (isTerminal(task.stage)) {
    const { shippedAt = 0 } = await workflowState(ctx, task)
    if (ctx.clock.now() - shippedAt > HOUR) return undefined
  }
  return `${task.repoId}~${task.slug}`
}

/** An idea an agent adds while it works on a task says which agent, and which card it came from. */
export function markOrigin(board: BoardState, card: BoardCard, { name, task }: Actor) {
  if (!task) return
  card.addedBy = name
  const from = board.cards.find((other) => other.task === task)
  if (from) card.addedFrom = from.id
}
