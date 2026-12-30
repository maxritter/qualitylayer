// Helper offer retention and saved helper report files (`research/<id>.md`).

import { join } from "node:path"
import { type Ctx, err, ok, type Result } from "../ctx.ts"
import type { FiledHelper } from "./briefs.ts"
import { RESEARCH_DIR } from "./docs/names.ts"
import { helpersLockPath, helpersPath, readHelperFile } from "./helpers-store.ts"
import type { Task } from "./task/store.ts"

/** Where a helper's report is kept, as written: `research/<id>.md` of the task's folder. */
export const helperResultFile = (id: string): string => `${RESEARCH_DIR}/${id}.md`

const RESULT_MAX_BYTES = 1_000_000

function mergeOffer(
  helper: FiledHelper,
  saved: FiledHelper | undefined,
  started: boolean,
): FiledHelper {
  const offer = { ...helper }
  if (!saved || !started) return offer
  if (saved.model === undefined) delete offer.model
  else offer.model = saved.model
  if (saved.effort === undefined) delete offer.effort
  else offer.effort = saved.effort
  return offer
}

/** Keep the model and effort each helper was really handed out with: the App shows its model. */
export async function rememberHelperOffers(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  helpers: readonly FiledHelper[],
): Promise<void> {
  if (helpers.length === 0) return
  await ctx.fs.withLock(helpersLockPath(task), async () => {
    const file = await readHelperFile(ctx, task)
    if (file === null) return
    const offers = { ...file.offers }
    for (const helper of helpers) {
      if (!helper.id || !file.ids.includes(helper.id)) continue
      offers[helper.id] = mergeOffer(
        helper,
        offers[helper.id],
        file.lines[helper.id]?.started !== undefined,
      )
    }
    if (JSON.stringify(offers) === JSON.stringify(file.offers ?? {})) return
    file.offers = offers
    await ctx.fs.atomicWrite(helpersPath(task), `${JSON.stringify(file, null, 2)}\n`)
  })
}

/** Whether this task handed out helper `id`: in its current set, a replaced one, or a brief file. */
async function ownsHelper(ctx: Ctx, task: Pick<Task, "runtimeDir">, id: string): Promise<boolean> {
  const file = await readHelperFile(ctx, task)
  if (file !== null && (file.ids.includes(id) || file.retired?.includes(id))) return true
  return ctx.fs.exists(join(task.runtimeDir, "briefs", `${id}.md`))
}

/**
 * Keep the report a research helper returned, at once: the agent's context may be compacted before
 * Research folds it into the document. A second save of the same id replaces the first.
 */
export async function saveHelperResult(
  ctx: Ctx,
  task: Pick<Task, "dir" | "runtimeDir">,
  id: string,
  markdown: string,
): Promise<Result<{ id: string; file: string; bytes: number }>> {
  const bad = (message: string) => err({ code: "bad_args" as const, message })
  if (!/^[A-Za-z0-9_-]{1,80}$/.test(id)) return bad(`"${id}" is not a helper id`)
  if (markdown.trim() === "") return bad("the report is empty; save the helper's whole response")
  const bytes = Buffer.byteLength(markdown)
  if (bytes > RESULT_MAX_BYTES) return bad("the report is over 1 MB")
  return ctx.fs.withLock(helpersLockPath(task), async () => {
    if (!(await ownsHelper(ctx, task, id)))
      return bad(`no helper ${id} was started for this task: use the id from its brief`)
    const file = helperResultFile(id)
    await ctx.fs.mkdir(join(task.dir, RESEARCH_DIR))
    await ctx.fs.atomicWrite(join(task.dir, file), markdown)
    // Absolute, as the briefs name their files, so the agent can open it from any directory.
    return ok({ id, file: join(task.dir, file), bytes })
  })
}
