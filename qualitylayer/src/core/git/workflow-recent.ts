// The files the App was just shown, by the exact version it was shown. A person reading a change asks
// for each file's diff in turn; working out the whole change again for each of them made the server's
// work grow with the square of the files. The version names its content, and every source is read again
// against its own hash, so a kept entry can only return what was shown, or fail.

import type { Ctx } from "../../ctx.ts"
import type { WalkFile } from "../review/walkthrough.ts"
import type { Task } from "../task/store.ts"
import { keep } from "./workflow-live-git.ts"
import { readLivePart } from "./workflow-live-source.ts"
import { readNetPart } from "./workflow-net-patch.ts"
import { type PageRequest, type WorkflowPage, workflowPage } from "./workflow-pages.ts"
import { type OwnedPart, readCommittedPart } from "./workflow-parts.ts"
import { savedPart } from "./workflow-saved.ts"
import { workingTaskKey } from "./working-records.ts"

type Shown = { file: WalkFile; parts: Map<string, OwnedPart>; at: number }

const FILES_KEPT = 4_000
/** Saved edits of a closed task expire; an entry never outlives a sitting. */
const SHOWN_MS = 15 * 60_000
const shown = new Map<string, Shown>()

const taskPrefix = (task: Task) => `${task.repoRoot}\0${workingTaskKey(task)}\0`
const keyOf = (task: Task, path: string, stamp: string) => `${taskPrefix(task)}${path}\0${stamp}`

/** Reads one part of a file with its patch, wherever its two sides are kept. */
export const partReader =
  (ctx: Ctx, task: Task) =>
  async (part: OwnedPart, budget: { left: number }): Promise<OwnedPart> => {
    if (part.net) return readNetPart(ctx, task, part, budget)
    if (part.live) return readLivePart(ctx, task, part, budget)
    if (!part.native) return readCommittedPart(ctx, task, part)
    const read = await savedPart(ctx, task, part.native.id, part.native.operation, budget)
    read.view.kind = part.view.kind
    read.view.label = part.view.label
    return read
  }

/** The App is about to show these versions. */
export function rememberShown(
  ctx: Ctx,
  task: Task,
  files: readonly WalkFile[],
  parts: ReadonlyMap<string, OwnedPart>,
): void {
  const at = ctx.clock.now()
  for (const file of files) {
    if (!file.stamp) continue
    const own = new Map(
      (file.parts ?? []).flatMap(({ stamp }) => {
        const part = parts.get(stamp)
        return part ? [[stamp, part] as const] : []
      }),
    )
    keep(shown, keyOf(task, file.path, file.stamp), { file, parts: own, at }, FILES_KEPT)
  }
}

/** The person cleared the task's saved history: nothing of it is served from memory. */
export function forgetShown(task: Task): void {
  const prefix = taskPrefix(task)
  for (const key of shown.keys()) if (key.startsWith(prefix)) shown.delete(key)
}

/** The diff of exactly the version that was shown; null when it is not known or no longer readable. */
export async function shownPage(
  ctx: Ctx,
  task: Task,
  request: PageRequest,
): Promise<WorkflowPage | null> {
  if (request.revision === undefined) return null
  const key = keyOf(task, request.path, request.revision)
  const entry = shown.get(key)
  if (!entry) return null
  if (ctx.clock.now() - entry.at > SHOWN_MS) {
    shown.delete(key)
    return null
  }
  const page = await workflowPage(
    ctx,
    entry.file,
    entry.parts,
    request,
    partReader(ctx, task),
  ).catch(() => null)
  // Cleared while it was read: what was read is not returned.
  return shown.get(key) === entry ? page : null
}
