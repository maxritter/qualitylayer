// A later version of the shared plan a task started from.

import { basename, join } from "node:path"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import type { Lineage } from "../share/types.ts"
import {
  type AdoptionRecord,
  ORIGINAL_FILE,
  originalPath,
  readAdoption,
  readValidatedSource,
  refused,
  type SharedOriginal,
  writeAdoption,
} from "./adoption.ts"
import { HTML_ORIGINAL } from "./adoption-page.ts"
import { freeOriginalName, ORIGINAL_FOLDER } from "./adoption-shared.ts"
import { isHtml, originalNamed } from "./adoption-source.ts"
import { isArchived } from "./archive.ts"
import { readmePath, type Task } from "./store.ts"

/** Whether this task still takes `lineage` as the next version of its plan: the same plan, still at Plan. */
export async function takesVersion(
  ctx: Ctx,
  task: Task,
  lineage: Lineage,
): Promise<Result<AdoptionRecord>> {
  const record = await readAdoption(ctx, task)
  const closed = task.stage !== "plan" || (await isArchived(ctx, task))
  if (closed || record?.source.kind !== "shared")
    return refused(
      "This task no longer takes another version of its plan. Start a new task from it.",
    )
  return record.lineage?.id === lineage.id
    ? ok(record)
    : refused("This is another plan than the one this task started from. Start a new task from it.")
}

/**
 * A shared plan that is still being planned takes a later version, whole or not at all: the record
 * names the new one last, every earlier original and document stays under `original/`, and an
 * approval asked for on the old text no longer stands.
 */
export async function replaceSharedPlan(
  ctx: Ctx,
  task: Task,
  source: SharedOriginal,
): Promise<Result<void>> {
  const takes = await takesVersion(ctx, task, source.lineage)
  if (!takes.ok) return takes
  const { original, lineage } = takes.data
  const repo = { root: task.repoRoot, id: task.repoId, commonDir: "" }
  const validated = await readValidatedSource(ctx, repo, source)
  if (!validated.ok) return validated
  const { bytes, ...read } = validated.data
  const path = originalPath(task, original.file)
  const before = await ctx.fs.readFile(path).catch(() => null)
  const kept = await freeOriginalName(ctx, task, `version-${lineage?.round ?? 1}-${original.file}`)
  const folder = await freeOriginalName(ctx, task, `version-${source.lineage.round}`)
  const params = { source, ...read, byteLength: bytes.length }
  const next = originalPath(task, isHtml(read.name) ? HTML_ORIGINAL : ORIGINAL_FILE)
  const restore = async () => {
    if (next !== path || before === null) await ctx.fs.remove(next)
    if (before !== null) await ctx.fs.atomicWrite(path, before)
  }
  try {
    await ctx.fs.mkdir(join(task.dir, ORIGINAL_FOLDER))
    if (before !== null) await ctx.fs.atomicWrite(join(task.dir, kept), before)
    const written = await writeAdoption(ctx, task, params, folder)
    if (!written.ok) {
      await restore()
      return written
    }
  } catch (cause) {
    await restore()
    return refused(
      `The new version could not be stored: ${cause instanceof Error ? cause.message : String(cause)}`,
    )
  }
  if (next !== path) await ctx.fs.remove(path)
  await nameNewOriginal(ctx, task, [original.file, original.sha256], [basename(next), read.digest])
  return ok(undefined)
}

/** The task's request names the original it starts from, so it names the new one now. */
async function nameNewOriginal(
  ctx: Ctx,
  task: Task,
  before: [file: string, digest: string],
  now: [file: string, digest: string],
): Promise<void> {
  const path = readmePath(task)
  const text = await ctx.fs.readFile(path)
  const next = text.replaceAll(originalNamed(...before), originalNamed(...now))
  if (next !== text) await ctx.fs.atomicWrite(path, next)
}
