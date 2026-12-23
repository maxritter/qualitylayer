// The versions of a stop's page that stood in front of the person: in the App's frame, or named by a
// gate's reply. Each is kept as it was then, because the file may be redrawn before they decide on it.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"
import { digestOfCopy, readCopy } from "./kept-file.ts"
import { stopPageName } from "./names.ts"

type At = Pick<Task, "runtimeDir">

/** More than one, for a window that still shows an earlier version. */
const KEPT = 8

const folder = (task: At) => join(task.runtimeDir, "stop-pages")
const start = (stop: string) => `${stopPageName(stop)}.shown-`
/** The version, then the digest of the kept file itself; one kept before that has only the version. */
const NAME = /^([a-f0-9]{64})(?:\.([a-f0-9]{64}))?\.html$/

type Version = { digest: string; path: string; copyDigest: string | undefined; at: number }

/** The kept versions, the newest first. */
async function kept(ctx: Ctx, task: At, stop: string): Promise<Version[]> {
  if (!(await ctx.fs.exists(folder(task)))) return []
  const versions: Version[] = []
  for (const { name } of await ctx.fs.entries(folder(task))) {
    const found = name.startsWith(start(stop)) ? NAME.exec(name.slice(start(stop).length)) : null
    if (found === null) continue
    const path = join(folder(task), name)
    versions.push({
      digest: found[1] as string,
      path,
      copyDigest: found[2],
      at: (await ctx.fs.stat?.(path))?.mtimeMs ?? 0,
    })
  }
  return versions.sort((a, b) => b.at - a.at)
}

/** Whether it stood in front of the person, also where its copy was damaged since. */
export const wasShown = async (
  ctx: Ctx,
  task: At,
  stop: string,
  digest: string,
): Promise<boolean> => (await kept(ctx, task, stop)).some((version) => version.digest === digest)

export const lastShown = async (ctx: Ctx, task: At, stop: string): Promise<string | null> =>
  (await kept(ctx, task, stop))[0]?.digest ?? null

/** The version as it was shown; null when no whole copy of it is there. */
export async function readShown(
  ctx: Ctx,
  task: At,
  stop: string,
  digest: string,
): Promise<string | null> {
  for (const version of await kept(ctx, task, stop)) {
    if (version.digest !== digest) continue
    const html = await readCopy(ctx, version.path, version.copyDigest)
    if (html !== null) return html
  }
  return null
}

export async function keepShown(
  ctx: Ctx,
  task: At,
  stop: string,
  version: { digest: string; html: string },
): Promise<void> {
  if ((await readShown(ctx, task, stop, version.digest)) !== null) return
  const name = `${start(stop)}${version.digest}.${digestOfCopy(version.html)}.html`
  await ctx.fs.mkdir(folder(task))
  await ctx.fs.atomicWrite(join(folder(task), name), version.html)
  for (const old of (await kept(ctx, task, stop)).slice(KEPT)) await ctx.fs.remove(old.path)
}
