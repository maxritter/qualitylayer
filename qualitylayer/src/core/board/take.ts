import type { Ctx, Result } from "../../ctx.ts"
import { isNativeAgent } from "../agents/ids.ts"
import type { RepoRef } from "../paths.ts"
import { loadTask } from "../task/store.ts"
import { getCard } from "./card-input.ts"
import { attachTask } from "./card-task.ts"
import { cardSlug } from "./progress.ts"
import { type Ledger, record, transact } from "./store.ts"
import type { BoardCard } from "./types.ts"

const TAKEN: Partial<Record<BoardCard["state"], string>> = {
  active: "is with agents already",
  "needs-you": "is started and waits for the person",
  shipped: "is shipped",
  archived: "is archived",
  failed: "could not start",
}

/** The card a session may start itself: an idea, or one still queued that no planner took. */
export function freeCard(repo: RepoRef, db: Ledger, id: string): BoardCard {
  const card = getCard(db, id)
  const { state, task } = card
  const claimed = db.claims[id]?.attempted ? "is being started by its agent" : undefined
  const taken = TAKEN[state] ?? claimed ?? (task ? "has a task" : undefined)
  if (!taken) return card
  const name = task && !card.remote ? ` (task ${cardSlug(repo, task)})` : ""
  throw Error(
    `${id} ${taken}${name}. No task was started. Take another idea: qualitylayer board next`,
  )
}

/** Starts a task for the card while the Board is held, so no card ever gets two. */
export async function takeCard(
  ctx: Ctx,
  repo: RepoRef,
  id: string,
  agent: string,
  start: () => Promise<Result<unknown>>,
): Promise<Result<unknown>> {
  const held = await transact(ctx, repo, async (db) => {
    const card = freeCard(repo, db, id)
    const started = await start()
    if (!started.ok) return started
    const task = await loadTask(ctx, repo, String((started.data as { task?: unknown }).task))
    if (!task) throw Error("The new task could not be found in this checkout.")
    const other = db.cards.find((one) => one.task === `${task.repoId}~${task.slug}`)
    if (other)
      throw Error(`${task.slug} is the task of ${other.id}. Start ${id} under another title.`)
    attachTask(card, task)
    // It runs here, whatever machine or branch it was meant for.
    delete card.machine
    delete card.branch
    delete db.claims[id]
    if (isNativeAgent(agent)) card.agent = agent
    record(db, isNativeAgent(agent) ? agent : "CLI", `Started ${card.title}`, ctx.clock.now(), card)
    return started
  })
  return held.ok ? held.data : held
}
