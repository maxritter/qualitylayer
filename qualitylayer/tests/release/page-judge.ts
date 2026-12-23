// Take only the page identity before the judge command runs. A later correction must not
// erase the fact that the reviewer had an earlier page, or substitute one drawn too late.
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs"
import { join } from "node:path"
import { stopPageOfFile } from "../../src/core/stop/names.ts"
import { readStopPage } from "../../src/core/stop/page.ts"
import { readShown } from "../../src/core/stop/shown.ts"
import type { Task } from "../../src/core/task/store.ts"
import { type Ctx, realCtx } from "../../src/ctx.ts"

type Witness = { slug: string; stop: string; digest: string; drawnAt: number }
export type JudgeRead = { at: number; page?: Witness }

export function firstJudge(
  dir: string,
  from: number,
  slug: string,
  stop: string,
): JudgeRead | null {
  const first = readdirSync(dir)
    .filter((name) => /^judge\.[a-zA-Z0-9]+$/.test(name))
    .map((name) => ({ name, at: statSync(join(dir, name)).mtimeMs }))
    .filter((m) => m.at >= from)
    .sort((a, b) => a.at - b.at)[0]
  if (!first) return null
  try {
    const pages = JSON.parse(readFileSync(`${join(dir, first.name)}.json`, "utf8")) as Witness[]
    const page = pages.find((p) => p.slug === slug && p.stop === stop)
    if (page) return { at: first.at, page }
  } catch {
    /* No earlier version is inferred without a receipt. */
  }
  return { at: first.at }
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
