// The versions of a stop's page that stood in front of the person: in the App's frame, or named by a
// gate's reply. Each is kept as it was then, because the file may be redrawn before they decide on it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { stopPageName } from "./names.ts"

type At = Pick<Task, "runtimeDir">

/** More than one, for a window that still shows an earlier version. */
const KEPT = 8

const folder = (task: At) => join(task.runtimeDir, "stop-pages")
const start = (stop: string) => `${stopPageName(stop)}.shown-`
const pathOf = (task: At, stop: string, digest: string) =>
  join(folder(task), `${start(stop)}${digest}.html`)

/** The digests of the kept versions, the newest first. */
async function kept(ctx: Ctx, task: At, stop: string): Promise<string[]> {
  if (!(await ctx.fs.exists(folder(task)))) return []
  const versions: { digest: string; at: number }[] = []
  for (const { name } of await ctx.fs.entries(folder(task))) {
    const digest = name.startsWith(start(stop)) ? name.slice(start(stop).length, -5) : ""
    if (!/^[a-f0-9]{64}$/.test(digest)) continue
    versions.push({
      digest,
      at: (await ctx.fs.stat?.(join(folder(task), name)))?.mtimeMs ?? 0,
    })
  }
  return versions.sort((a, b) => b.at - a.at).map(({ digest }) => digest)
}

export const wasShown = (ctx: Ctx, task: At, stop: string, digest: string): Promise<boolean> =>
  ctx.fs.exists(pathOf(task, stop, digest))

export const lastShown = async (ctx: Ctx, task: At, stop: string): Promise<string | null> =>
  (await kept(ctx, task, stop))[0] ?? null

export const readShown = (
  ctx: Ctx,
  task: At,
  stop: string,
  digest: string,
): Promise<string | null> => ctx.fs.readFile(pathOf(task, stop, digest)).catch(() => null)

export async function keepShown(
  ctx: Ctx,
  task: At,
  stop: string,
  version: { digest: string; html: string },
): Promise<void> {
  if (await wasShown(ctx, task, stop, version.digest)) return
  await ctx.fs.mkdir(folder(task))
  await ctx.fs.atomicWrite(pathOf(task, stop, version.digest), version.html)
  for (const old of (await kept(ctx, task, stop)).slice(KEPT))
    await ctx.fs.remove(pathOf(task, stop, old))
}
