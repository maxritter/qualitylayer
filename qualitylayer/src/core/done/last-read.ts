// What changed after the last reading. Nobody is called back for a fix, so the person's review says it plainly.

import type { Ctx } from "../../ctx.ts"
import { readByStages } from "../factory-runtime/stage-review-since.ts"
import { pinnedRunOf } from "../factory-runtime/stage-text.ts"
import type { Task } from "../task/store.ts"
import { besideCode, type Files, filesNow, readEnded, readReviews } from "./reviews.ts"

/** The code files no reviewer has read as they are now; none while nobody read the change at all. */
export async function changedSinceRead(ctx: Ctx, task: Task): Promise<string[]> {
  const read: Files[] = []
  for (const { id, files } of await readReviews(ctx, task))
    if ((await readEnded(ctx, task, id)) !== null) read.push(files)
  const run = await pinnedRunOf(ctx, task)
  if (run !== null) read.push(...(await readByStages(ctx, task, run)))
  if (read.length === 0) return []
  return Object.entries(await filesNow(ctx, task)).flatMap(([path, holds]) =>
    besideCode(path) || read.some((files) => files[path] === holds) ? [] : [path],
  )
}
