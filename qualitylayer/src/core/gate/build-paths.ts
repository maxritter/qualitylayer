import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { EVIDENCE_DIR } from "../docs/names.ts"
import type { Task } from "../task/store.ts"
import { normalizedLineEnds, trimEndCharacters } from "../text-boundaries.ts"

export { fileRevision } from "../git/entry-revision.ts"

export const digest = (value: string | Uint8Array) =>
  createHash("sha256").update(value).digest("hex")

export const evidenceFolder = (task: Pick<Task, "dir">) => join(task.dir, EVIDENCE_DIR)

/**
 * A judge's captured proof, digested into the receipt's `proof` map so the
 * receipt names the bytes its verdict saw (no gate re-reads that map yet).
 * Whitespace cannot change what a text capture shows, so line endings,
 * trailing spaces and blank lines at the end are normalised: tidying them for
 * git's whitespace check keeps the verdict. Binary proof, such as a
 * screenshot, stays bound byte for byte.
 */
export async function evidenceRevision(ctx: Ctx, path: string): Promise<string> {
  if (!(await ctx.fs.exists(path))) return "missing"
  const bytes = ctx.fs.readBytes
    ? await ctx.fs.readBytes(path)
    : new TextEncoder().encode(await ctx.fs.readFile(path))
  if (bytes.includes(0)) return digest(bytes)
  let text: string
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes)
  } catch {
    return digest(bytes)
  }
  return `text:${digest(trimEndCharacters(normalizedLineEnds(text), "\n"))}`
}

/** Whether a changed path is one the plan names: the file itself, or a file inside a folder it names. */
export const within = (paths: string[], file: string) =>
  paths.some((p) => file === p || file.startsWith(p.endsWith("/") ? p : `${p}/`))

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
