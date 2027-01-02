// What each slice of a build took: the files that changed while it was built, and how long that was. After a
// tool call QualityLayer looks whether the last task of a slice was ticked in 02-implement.md, and compares the
// change with how it stood when the slice before was ready. The agent reports nothing for it. Slices ticked
// in one go, a slice that was ready when it was first seen and one that was renamed or moved have no numbers.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { type Slice, slicesOf } from "../docs/slices.ts"
import { type Task, taskDocPath } from "../task/store.ts"
import { type Files, filesNow, movedFiles } from "./reviews.ts"

type Took = Required<Pick<Slice, "files" | "ms">>

/** A slice is known by its place and title. */
type SliceLog = {
  /** When the list was written, then when the last slice was ready. */
  at: number
  /** The change as it was then. */
  files: Files
  /** Each slice as it was last seen: whether all of its tasks were ticked. */
  seen: Record<string, boolean>
  slices: Record<string, Took>
}

const keyOf = ({ title }: Slice, at: number): string => `${at}:${title}`

const seenIn = (slices: readonly Slice[]): SliceLog["seen"] =>
  Object.fromEntries(
    slices.map((slice, at) => [keyOf(slice, at), slice.tasks.every((t) => t.done)]),
  )

const ready = (seen: SliceLog["seen"]): number => Object.values(seen).filter(Boolean).length

export const sliceLogPath = (task: Pick<Task, "runtimeDir">): string =>
  join(task.runtimeDir, "slices.json")

export function parseSliceLog(text: string): SliceLog | null {
  try {
    return JSON.parse(text) as SliceLog
  } catch {
    return null
  }
}

async function nextLog(
  ctx: Ctx,
  task: Task,
  log: SliceLog | null,
  seen: SliceLog["seen"],
): Promise<SliceLog> {
  const at = ctx.clock.now()
  if (log === null)
    return { at, files: ready(seen) > 0 ? await filesNow(ctx, task) : {}, seen, slices: {} }
  const fresh = Object.keys(seen).filter((key) => seen[key] && log.seen[key] !== true)
  const [only = ""] = fresh
  const one = fresh.length === 1 && log.seen[only] === false
  // A title or place that changed is no work.
  if (!one && ready(seen) <= ready(log.seen)) return { ...log, seen }
  const files = await filesNow(ctx, task)
  const slices = Object.fromEntries(
    Object.entries(log.slices).filter(([key]) => !fresh.includes(key)),
  )
  if (one) {
    // A slice that was opened again took both times.
    const before = log.slices[only] ?? { files: [], ms: 0 }
    slices[only] = {
      files: [...new Set([...before.files, ...movedFiles(log.files, files)])],
      ms: before.ms + at - log.at,
    }
  }
  return { at, files, seen, slices }
}

/** After each tool call of the task's agents: whether the slices are new or got further. Else it reads two small files. */
export async function noteSlices(ctx: Ctx, task: Task): Promise<boolean> {
  // A last tick and `done` in one command: the task is in Verify by now.
  if (task.stage !== "implement" && task.stage !== "verify") return false
  const file = taskDocPath(task, "implement")
  const path = sliceLogPath(task)
  const look = async () => {
    const [text, log] = await Promise.all(
      [file, path].map((each) => ctx.fs.readFile(each).catch(() => "")),
    )
    const seen = seenIn(slicesOf(text ?? ""))
    const before = parseSliceLog(log ?? "")
    const same = JSON.stringify(before?.seen ?? {}) === JSON.stringify(seen)
    return same ? null : { before, seen }
  }
  if ((await look()) === null) return false
  await ctx.fs.withLock(`${path}.lock`, async () => {
    const now = await look()
    if (now === null) return
    const log = await nextLog(ctx, task, now.before, now.seen)
    await ctx.fs.atomicWrite(path, `${JSON.stringify(log)}\n`)
  })
  return true
}

/** The slices with what each took, where that was noted. */
export const withTook = (slices: readonly Slice[], log: SliceLog | null): Slice[] =>
  slices.map((slice, at) => ({ ...slice, ...log?.slices[keyOf(slice, at)] }))
