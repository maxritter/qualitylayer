// `done --leave "part:<id>"` on a large change: the person dropped that part.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { stopDropped } from "../board/drop-stop.ts"
import { dropPart as dropFromBoard } from "../board/ledger-actions.ts"
import { transact } from "../board/store.ts"
import { partName } from "../board/task-parts.ts"
import type { BoardCard } from "../board/types.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { unknownIds } from "./leave.ts"
import type { At } from "./review-steps.ts"

/** Records that the person dropped the part and stops its agent, in words; null where `--leave` names none. */
async function dropPart(
  ctx: Ctx,
  task: Task,
  given: { what: string; why: string },
  open: readonly BoardCard[],
): Promise<Result<string> | null> {
  const name = given.what.trim()
  const why = given.why.replace(/\s+/g, " ").trim()
  if (!name.startsWith(partName("")) || why === "") return null
  const part = open.find(({ id }) => partName(id) === name)
  if (part === undefined) return err({ code: "bad_args", message: unknownIds([name]) })
  const what = `The part “${part.title}” has not shipped`
  const dropped = await transact(ctx, { id: task.repoId }, async (db) => {
    const card = db.cards.find(({ id }) => id === part.id)
    if (!card) throw Error(unknownIds([name]))
    await appendEvent(ctx, task, { event: "point_left", by: "agent", id: name, what, why })
    // Its start may have given it a task since `open` was read.
    const now = structuredClone(card)
    dropFromBoard(db, card, why, ctx.clock.now())
    return now
  })
  if (!dropped.ok) return dropped
  return ok(await stopDropped(ctx, { id: task.repoId, root: task.repoRoot }, dropped.data))
}

/** Takes up the `--leave` of this call where it drops a part: whether it did, or why it cannot. */
export async function dropsPart(
  ctx: Ctx,
  at: At,
  open: readonly BoardCard[],
): Promise<Result<boolean>> {
  const { leave, ...rest } = at.options
  const dropped = leave ? await dropPart(ctx, at.task, leave, open) : null
  if (dropped === null) return ok(false)
  if (!dropped.ok) return dropped
  if (dropped.data) at.first.push(dropped.data)
  at.options = rest
  return ok(true)
}
