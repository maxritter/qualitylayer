// Take only the page identity before the judge command runs. A later correction must not
// erase the fact that the reviewer had an earlier page, or substitute one drawn too late.
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { readHelperFile, readPastSets, reportedSpan } from "../../src/core/helpers-store.ts"
import { stopPageName, stopPageOfFile } from "../../src/core/stop/names.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { readShown } from "../../src/core/stop/shown.ts"
import type { Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"

type Witness = { slug: string; stop: string; digest: string; drawnAt: number }
/** `checks`: when the agent checked this stop's page, each a moment at which the page stood. */
export type JudgeRead = { at: number; page?: Witness; checks?: number[] }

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

export function firstJudge(
  dir: string,
  from: number,
  slug: string,
  stop: string,
): JudgeRead | null {
  const since = (prefix: string) => seenAt(dir, prefix).filter((mark) => mark.at >= from)
  const first = since("judge.").sort((a, b) => a.at - b.at)[0]
  if (!first) return null
  const checks = stop === "" ? [] : since(`${stopPageName(stop)}.check.`).map((mark) => mark.at)
  try {
    const pages = JSON.parse(readFileSync(`${join(dir, first.name)}.json`, "utf8")) as Witness[]
    const page = pages.find((p) => p.slug === slug && p.stop === stop)
    if (page) return { at: first.at, page, checks }
  } catch {
    /* No earlier version is inferred without a receipt. */
  }
  return { at: first.at, checks }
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

// A page run owns a single disposable project. Never discover tasks from personal state.
if (import.meta.main) {
  const [marker, repo] = process.argv.slice(2)
  if (!marker || !repo) throw new Error("Missing observation path")
  const ctx = realCtx({
    cwd: repo,
    env: { QUALITYLAYER_NO_BROWSER: "1", HOME: repo, QUALITYLAYER_HOME: join(repo, ".test") },
  })
  const plans = join(realpathSync(repo), "docs", "plans")
  const pages: Witness[] = []
  if (realpathSyncSafe(plans) === plans)
    for (const slug of readdirSync(plans)) {
      const dir = join(plans, slug),
        folder = join(dir, "artifacts")
      if (!slug || realpathSyncSafe(folder) !== folder) continue
      for (const name of readdirSync(folder)) {
        const stop = stopPageOfFile(name)?.slice("page-".length)
        if (!stop) continue
        const page = await readStopPage(ctx, { dir }, stop)
        if (page) pages.push({ slug, stop, digest: page.digest, drawnAt: page.drawnAt })
      }
    }
  await Bun.write(`${marker}.json`, JSON.stringify(pages))
}
function realpathSyncSafe(path: string) {
  try {
    return realpathSync(path)
  } catch {
    return null
  }
}
