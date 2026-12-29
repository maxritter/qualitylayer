// Take only the page identity before the judge command runs. A later correction must not
// erase the fact that the reviewer had an earlier page, or substitute one drawn too late.
// The wrapper keeps the pages with plain shell, since an agent's sandbox may stop Bun; they are read
// here, outside of it.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { join } from "node:path"
import { readHelperFile, readPastSets, reportedSpan } from "../../src/core/helpers-store.ts"
import { stopPageName } from "../../src/core/stop/names.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { readShown } from "../../src/core/stop/shown.ts"
import type { Task } from "../../src/core/task/store.ts"
import type { Ctx } from "../../src/ctx.ts"

type Witness = { slug: string; stop: string; digest: string; drawnAt: number }
/**
 * `checks`: when a check of this stop's page found nothing, each a moment at which the page stood.
 * `error`: what kept the wrapper from keeping a page.
 */
export type JudgeRead = { at: number; page?: Witness; checks: number[]; error?: string }

/** What the wrapper writes: beside a marker its pages and the check's answer, and what went wrong. */
export const KEPT = ".kept"
export const SAID = ".said"
export const ERRORS = "errors.txt"

const seenAt = (dir: string, prefix: string) =>
  readdirSync(dir)
    .filter((name) => name.startsWith(prefix) && /^[a-zA-Z0-9]+$/.test(name.slice(prefix.length)))
    .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))

/** The first work report of a reviewer handed out since; asking for its brief starts none. */
export async function reviewerBegan(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  from: number,
): Promise<number | null> {
  const now = await readHelperFile(ctx, task)
  const running = now?.role === "judge" ? reportedSpan(now)?.started : undefined
  const past = (await readPastSets(ctx, task)).filter((set) => set.role === "judge")
  const begun = [...past.map((set) => set.started), ...(running === undefined ? [] : [running])]
  const since = begun.filter((at) => at >= from)
  return since.length === 0 ? null : Math.min(...since)
}

export async function firstJudge(
  ctx: Ctx,
  dir: string,
  from: number,
  slug: string,
  stop: string,
): Promise<JudgeRead | null> {
  const since = (prefix: string) => seenAt(dir, prefix).filter((mark) => mark.at >= from)
  const first = since("judge.").sort((a, b) => a.at - b.at)[0]
  if (!first) return null
  const checks: number[] = []
  for (const mark of since(`${stopPageName(stop)}.stood.`))
    if (
      foundNothing(textOf(join(dir, mark.name + SAID))) &&
      (await kept(ctx, dir, mark.name, slug, stop))
    )
      checks.push(mark.at)
  const page = await kept(ctx, dir, first.name, slug, stop)
  const error = textOf(join(dir, ERRORS)).trim().slice(0, 512)
  return { at: first.at, ...(page ? { page } : {}), checks, ...(error ? { error } : {}) }
}

const textOf = (path: string) => (existsSync(path) ? readFileSync(path, "utf8") : "")

/** The page of this task and stop as it was kept beside a marker; nothing is inferred without one. */
async function kept(
  ctx: Ctx,
  dir: string,
  marker: string,
  slug: string,
  stop: string,
): Promise<Witness | null> {
  const page = await readStopPage(ctx, { dir: join(dir, marker + KEPT, slug) }, stop)
  return page && { slug, stop, digest: page.digest, drawnAt: page.drawnAt }
}

/** Whether an artifact check's answer, as JSON or as text, says the page has no findings. */
function foundNothing(said: string): boolean {
  try {
    const reply = JSON.parse(said) as { ok?: unknown; valid?: unknown }
    return reply.ok === true && reply.valid === true
  } catch {
    return /^valid: true$/m.test(said)
  }
}

export async function versionAtJudge(
  ctx: Ctx,
  task: Task,
  stop: string,
  judge: JudgeRead,
  from: number,
) {
  const page = judge.page
  if (
    !page ||
    page.slug !== task.slug ||
    page.stop !== stop ||
    page.drawnAt < from ||
    page.drawnAt >= judge.at ||
    !/^[a-f0-9]{64}$/.test(page.digest)
  )
    return null
  // A matching packed copy proves that the product also read this version.
  return await readShown(ctx, task, stop, page.digest)
}
