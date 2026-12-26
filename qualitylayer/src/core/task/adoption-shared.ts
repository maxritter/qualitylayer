// What a shared plan brings beside its page: the plan's text and the designs it names, under
// `original/` in the task's folder. They are bound by digest like the original itself.

import { createHash } from "node:crypto"
import { dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "./store.ts"

export const ORIGINAL_FOLDER = "original"
export type KeptDocument = { file: string; sha256: string; bytes: number }

const digest = (text: string) => createHash("sha256").update(text).digest("hex")

export async function keepDocuments(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  documents: readonly { path: string; text: string }[],
): Promise<KeptDocument[]> {
  const kept: KeptDocument[] = []
  for (const { path, text } of documents) {
    const file = `${ORIGINAL_FOLDER}/${path}`
    await ctx.fs.mkdir(dirname(join(task.dir, file)))
    await ctx.fs.atomicWrite(join(task.dir, file), text)
    kept.push({ file, sha256: digest(text), bytes: Buffer.byteLength(text) })
  }
  return kept
}

/** Each document as it is on disk now, beside what its record says. */
export async function documentDigests(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  documents: readonly KeptDocument[] = [],
): Promise<[file: string, now: string, recorded: string][]> {
  return Promise.all(
    documents.map(async ({ file, sha256 }): Promise<[string, string, string]> => {
      const text = await ctx.fs.readFile(join(task.dir, file)).catch(() => null)
      return [file, text === null ? "missing" : digest(text), sha256]
    }),
  )
}

export const documentsIntact = async (
  ctx: Ctx,
  task: Pick<Task, "dir">,
  documents?: readonly KeptDocument[],
): Promise<boolean> =>
  (await documentDigests(ctx, task, documents)).every(([, now, recorded]) => now === recorded)

/** The original a later version takes the place of, kept to look back at. */
export async function keepEarlier(
  ctx: Ctx,
  task: Pick<Task, "dir">,
  file: string,
  round: number,
): Promise<void> {
  const path = join(task.dir, file)
  if (!(await ctx.fs.exists(path))) return
  const kept = join(task.dir, ORIGINAL_FOLDER, `version-${round}-${file}`)
  await ctx.fs.mkdir(dirname(kept))
  await ctx.fs.atomicWrite(kept, await ctx.fs.readFile(path))
  await ctx.fs.remove(path)
}
