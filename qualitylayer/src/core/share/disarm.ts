// Until version 16 a folder someone shared could bring a file an agent reads as its instructions, such
// as CLAUDE.md. None is written any more. What such an opening left is renamed when its page is shown,
// updated or handed to an agent, and only where it is certain that it came with the page. Of any other
// file with such a name the person and the agent are told.

import { lstat, rename } from "node:fs/promises"
import { join, relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { taken } from "../artifact/lasting-files.ts"
import { isInstructions } from "./paths.ts"
import { checkoutsOf } from "./record-place.ts"
import { markVetted, type SharedPage, sharedPage } from "./records.ts"

/** Writing a folder and its record took no longer than this. */
const OPENING_MS = 120_000

/**
 * Written while the page was opened, and by nobody since. A copy can bring an old date along; the time
 * of its last change of any kind (`ctime`) is the system's own, and nothing sets that back.
 */
async function cameWith(path: string, openedAt: number): Promise<boolean> {
  const entry = await lstat(path)
  const then = (ms: number) => ms > openedAt - OPENING_MS && ms <= openedAt
  return entry.isFile() && then(entry.mtimeMs) && then(entry.ctimeMs)
}

/** Whether Git tracks a file; no clear answer counts as yes. */
async function isTracked(ctx: Ctx, root: string, path: string): Promise<boolean> {
  const listed = await ctx.git.run(root, ["ls-files", "-z", "--", relative(root, path)])
  return listed.code !== 0 || listed.stdout !== ""
}

/** Gives a file a name no agent looks for: `CLAUDE.md.txt`. Its text stays as it is. */
async function rest(path: string): Promise<void> {
  let next = `${path}.txt`
  for (let count = 2; await taken(next); count++) next = `${path}-${count}.txt`
  await rename(path, next)
}

function folderOf(root: string, page: string): string | null {
  const [, scope, rest = ""] = /^(task|project):(.+)$/.exec(page) ?? []
  if (scope === "project") return join(root, "docs/artifacts", rest)
  const [slug = "", name = ""] = rest.split("/")
  return scope === "task" ? join(root, "docs/plans", slug, "artifacts", name) : null
}

type Vetted = { renamed: string[]; unsure: string[] }

async function vetFolder(
  ctx: Ctx,
  root: string,
  dir: string,
  { at, renamed, unsure }: Vetted & { at: number },
): Promise<void> {
  if (!(await lstat(dir).catch(() => null))?.isDirectory()) return
  const glob = new Bun.Glob("**/*").scan({ cwd: dir, dot: true, followSymlinks: false })
  for (const file of (await Array.fromAsync(glob)).filter((path) => isInstructions(path))) {
    const path = join(dir, file)
    const name = file.split(sep).join("/")
    if ((await cameWith(path, at)) && !(await isTracked(ctx, root, path))) {
      await rest(path)
      renamed.push(name)
    } else unsure.push(name)
  }
}

/**
 * The record of a page, once its folder was looked through. That happens one time: a folder opened by
 * this version holds only what a page is made of, and anything added to it is the person's own.
 */
export async function vetReceived(
  ctx: Ctx,
  { repoId, page }: { repoId: string; page: string },
): Promise<SharedPage | undefined> {
  const record = repoId === "" ? undefined : await sharedPage(ctx, repoId, page)
  if (record?.received === undefined || record.received.vetted) return record
  const found = { at: record.received.at, renamed: [], unsure: [] }
  for (const root of await checkoutsOf(ctx, repoId)) {
    const dir = folderOf(root, page)
    if (dir !== null) await vetFolder(ctx, root, dir, found)
  }
  await markVetted(ctx, repoId, page, found)
  return sharedPage(ctx, repoId, page)
}
