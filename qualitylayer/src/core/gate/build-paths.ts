import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { Task } from "../task/store.ts"

export { fileRevision } from "../git/entry-revision.ts"

export const digest = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex")

export const savedRevisionPath = (task: Pick<Task, "runtimeDir">) =>
  join(task.runtimeDir, "build-revision.json")

/** Read the cached build revision saved beside the task's state. */
export async function savedRevision(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ seen: string; revision: string } | undefined> {
  try {
    const saved = JSON.parse(await ctx.fs.readFile(savedRevisionPath(task)))
    return typeof saved?.seen === "string" && typeof saved?.revision === "string"
      ? { seen: saved.seen, revision: saved.revision }
      : undefined
  } catch {
    return undefined
  }
}
