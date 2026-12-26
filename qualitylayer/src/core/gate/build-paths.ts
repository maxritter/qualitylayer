import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { EVIDENCE_DIR } from "../docs/names.ts"
import { allTasks } from "../docs/outline.ts"
import { readCards } from "../docs/outline-files.ts"
import { buildBase } from "../git/base.ts"
import { sliceCommits } from "../git/build-start.ts"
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

/**
 * The paths the plan's tasks name in their Files blocks, or null when it names none. Another session
 * editing other files in the same checkout (a website, a README) is not this build's code.
 */
export async function plannedPaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const paths = [...new Set(allTasks(await readCards(ctx, task.dir)).flatMap((t) => t.files))]
  return paths.length > 0 ? paths : null
}

/** Whether a changed path is one the plan names: the file itself, or a file inside a folder it names. */
export const within = (paths: string[], file: string) =>
  paths.some((p) => file === p || file.startsWith(p.endsWith("/") ? p : `${p}/`))

/**
 * The files this task's own commits changed (`commit slice` and `commit fix` record each one), or
 * null when it recorded none. On a branch other sessions commit to as well, their commits are not
 * the build's: they never expire its checks (Max, 2026-10-13).
 */
async function ownCommitPaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const commits = await sliceCommits(ctx, task)
  if (commits.length === 0) return null
  const listed = await ctx.git.run(task.repoRoot, [
    "show",
    "--name-only",
    "--format=",
    "-z",
    ...commits,
  ])
  if (listed.code !== 0) return null
  return [
    ...new Set(
      listed.stdout
        .split("\0")
        .map((p) => p.trim())
        .filter((p) => p !== "" && !p.startsWith("docs/plans/")),
    ),
  ]
}

/**
 * The paths that are the build's own: the files its tasks name and every file its own commits
 * changed. Null when the plan names none: nothing is then left out. A step that decides from these
 * ignores what another session saves or commits in the same checkout.
 */
export async function buildOwnPaths(ctx: Ctx, task: Task): Promise<string[] | null> {
  const planned = await plannedPaths(ctx, task)
  if (planned === null) return null
  const own = await ownCommitPaths(ctx, task)
  if (own !== null) return [...new Set([...planned, ...own])]
  // No recorded commits (a task from before they were recorded): every commit since the base.
  const base = await buildBase(ctx, task).catch(() => null)
  if (base === null) return null
  const committed = await ctx.git.run(task.repoRoot, ["diff", "--name-only", `${base}..HEAD`])
  if (committed.code !== 0) return null
  return [...new Set([...planned, ...committed.stdout.split("\n").filter((p) => p.trim() !== "")])]
}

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
