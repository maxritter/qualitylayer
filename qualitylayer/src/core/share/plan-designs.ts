// The designs a shared plan names, as working copies among the task's own, where its page and its Plan
// can use them. A later version of the plan brings its designs along; the page before stays in History.

import { join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { TASK_ARTIFACTS } from "../artifact/format.ts"
import { taken } from "../artifact/lasting-files.ts"
import { excludeArtifacts } from "../artifact/store.ts"
import { mutateArtifact, sourceRevision } from "../artifact/workspace.ts"
import { exportName } from "../export/prepare.ts"
import type { RepoRef } from "../paths.ts"
import type { Task } from "../task/store.ts"
import { arriving } from "./arrival.ts"
import { type Bundle, type SharedFile, textOf } from "./bundle.ts"
import { RESERVED } from "./open-artifact.ts"
import { saveReceived } from "./received.ts"
import { forgetPage, sharedPages, taskPage } from "./records.ts"

/** The designs of a plan that are pages; anything else in the list is not one. */
export const planDesigns = ({ designs }: Bundle): SharedFile[] =>
  designs.filter((file) => /\.html$/i.test(file.path) && /<html\b/i.test(textOf(file)))

/** `login.html` or `Login-Page.html` as a name a task's artifact can have. */
const designName = (path: string): string => {
  const name = exportName(path.replace(/\.html$/i, "")).slice(0, 80)
  return RESERVED.test(name) ? `shared-${name}` : name
}

type Copy = { name: string; html: string; before: string | null }

/** A name for the design: the file this plan brought before under it, or one nothing stands on. */
async function placeFor(
  folder: string,
  base: string,
  isOurs: (name: string) => boolean,
  used: ReadonlySet<string>,
): Promise<{ name: string; replaces: boolean }> {
  for (let count = 1; ; count++) {
    const name = count === 1 ? base : `${base}-${count}`
    if (used.has(name) || (await taken(join(folder, name)))) continue
    const here = await taken(join(folder, `${name}.html`))
    if (!here || isOurs(name)) return { name, replaces: here }
  }
}

async function placeCopies(ctx: Ctx, task: Task, bundle: Bundle): Promise<Copy[]> {
  const folder = join(task.dir, TASK_ARTIFACTS)
  const brought = (await sharedPages(ctx, task.repoId)).filter(
    ({ from }) => from === bundle.lineage.id,
  )
  const isOurs = (name: string) => brought.some(({ page }) => page === taskPage(task.slug, name))
  const used = new Set<string>()
  const copies: Copy[] = []
  for (const design of planDesigns(bundle)) {
    const { name, replaces } = await placeFor(folder, designName(design.path), isOurs, used)
    used.add(name)
    const before = replaces ? await ctx.fs.readFile(join(folder, `${name}.html`)) : null
    copies.push({ name, html: textOf(design), before })
  }
  return copies
}

/** `undo` takes them away again; `files` are where they stand in the task's folder. */
export type PutDesigns = { undo: () => Promise<void>; files: string[] }

/** Writes them, or none of them. */
export async function putDesigns(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  bundle: Bundle,
): Promise<Result<PutDesigns>> {
  const home = {
    ...{ scope: "task" as const, dir: task.dir, runtimeDir: task.runtimeDir },
    root: task.repoRoot,
  }
  const done: Copy[] = []
  const undo = async () => {
    for (const { name, before } of done) {
      const path = join(task.dir, TASK_ARTIFACTS, `${name}.html`)
      if (before !== null) await ctx.fs.atomicWrite(path, before)
      else {
        await ctx.fs.remove(path)
        await forgetPage(ctx, task.repoId, taskPage(task.slug, name))
      }
    }
  }
  const copies = await placeCopies(ctx, task, bundle)
  if (copies.length > 0) await excludeArtifacts(ctx, repo.commonDir, "task")
  for (const copy of copies) {
    const { name, html, before } = copy
    if (html === before) continue
    const written = await arriving(
      ctx,
      { repoId: task.repoId, page: taskPage(task.slug, name) },
      { title: name, comments: [], from: bundle.lineage.id },
      () =>
        mutateArtifact(ctx, home, `${TASK_ARTIFACTS}/${name}.html`, {
          action: "write",
          expected: before === null ? "0" : sourceRevision(before),
          html,
        }),
    )
    if (!written.ok) {
      await undo()
      return written
    }
    done.push(copy)
  }
  const received = { at: ctx.clock.now(), comments: [] }
  for (const { name } of copies)
    await saveReceived(
      ctx,
      { repoId: task.repoId, page: taskPage(task.slug, name) },
      { title: name, received, from: bundle.lineage.id },
    )
  return ok({ undo, files: copies.map(({ name }) => `${TASK_ARTIFACTS}/${name}.html`) })
}
