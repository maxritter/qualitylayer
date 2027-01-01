// `done --fixed "<id>"`: a finding the agent fixed in another file than it names, or after it had left it with
// a reason. The fix is the agent's to prove. Nobody is called back for it, and the person's review names every
// file that changed after the last reading (last-read.ts).

import { type Ctx, err, type Result } from "../../ctx.ts"
import { openFindings } from "../factory-runtime/settled.ts"
import { stageNow } from "../factory-runtime/stage-review-since.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import { leftRed } from "../red-checks.ts"
import { appendEvent, type Task } from "../task/store.ts"
import { readAllVerdictEntries } from "../verdicts-read.ts"
import { idsIn, unknownIds } from "./leave.ts"
import { leftNow } from "./left-open.ts"
import { filesNow, findingsOf, movedFiles, readEnded, readReviews } from "./reviews.ts"

/** What a reviewer found: the key it is settled by, and whether anything changed since it was read last. */
type Found = { key: unknown; moved: boolean }

async function foundLast(ctx: Ctx, task: Task): Promise<Map<string, Found>> {
  const found = new Map<string, Found>()
  const now = await filesNow(ctx, task)
  for (const { id, seat, points } of await readReviews(ctx, task)) {
    const ended = await readEnded(ctx, task, id)
    if (ended === null) continue
    const moved = movedFiles(ended.files, now).length > 0
    for (const each of findingsOf(seat, await readAllVerdictEntries(ctx, task, id))) {
      const key = points.find(({ n }) => n === each.point)?.outcome ?? each.id
      found.set(each.id, { key, moved })
    }
  }
  const run = await pinnedRunOf(ctx, task)
  const own = openFindings(run).filter(({ record }) => record.point === "review")
  if (run === null || own.length === 0) return found
  const { since } = await stageNow(ctx, task, run)
  for (const { id, record } of own)
    found.set(id, { key: id, moved: since.moved(record.stepId)?.length !== 0 })
  return found
}

/** Takes the agent's word for a fix; an approved change keeps what the person approved. */
export async function takeBack(
  ctx: Ctx,
  task: Task,
  what: string | undefined,
): Promise<Result<never> | null> {
  if (what === undefined || task.stage === "shipped") return null
  const left = await leftNow(ctx, task)
  const keys = new Map<string, unknown>([...left].map(([key, { id }]) => [id, key]))
  for (const command of (await leftRed(ctx, task)).keys())
    keys.set(`check:${command}`, `check:${command}`)
  const found = await foundLast(ctx, task)
  const ids = idsIn(what)
  const unknown = ids.filter((id) => !keys.has(id) && !found.has(id))
  if (unknown.length > 0) {
    const known = keys.size === 0 ? "" : ` Left with a reason: ${[...keys.keys()].join(", ")}.`
    return err({ code: "bad_args", message: `${unknownIds(unknown)}${known}` })
  }
  const same = ids.filter((id) => found.get(id)?.moved === false)
  if (same.length > 0)
    return err({
      code: "bad_args",
      message: `Nothing was recorded: no file changed since ${same.join(", ")} ${same.length === 1 ? "was" : "were"} found.`,
    })
  for (const id of ids) {
    const key = keys.get(id) ?? found.get(id)?.key
    // A scan looks again by itself; until it finds nothing there, the reason stands.
    if (left.get(key)?.scanned) continue
    await appendEvent(ctx, task, { event: "left_over", by: "agent", id: key, fixed: true })
  }
  return null
}
