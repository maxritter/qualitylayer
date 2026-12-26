import { isAbsolute, join, relative, resolve, sep } from "node:path"
import type { Ctx } from "../../../ctx.ts"
import { projectRuntimeDir } from "../../paths.ts"
import { CONTENT_LIMIT, witnessed } from "./witness.ts"

export {
  otherTasksOnly,
  ownEdits,
  ownEditTimes,
  ownRecordSpan,
  recordedBytes,
} from "./records-query.ts"
export {
  type SharedCheckoutOverlap,
  sharedOverlapNotice,
  sharedTaskOverlaps,
} from "./shared-overlaps.ts"

export type SessionEdits = {
  task: string
  files: Record<string, number>
  contents?: Record<string, string>
  /** The files that were executable when `contents` was read. */
  runs?: string[]
  /** The commits this session's shell commands left at HEAD (`git commit` and the like), by time. */
  commits?: Record<string, number>
}

/** An edit older than this says nothing about what is uncommitted now. */
export const KEEP_MS = 3 * 24 * 3_600_000

/** The earliest time the records can still vouch for: anything before it has expired from them. */
export const editsKeptSince = (ctx: Ctx): number => ctx.clock.now() - KEEP_MS

export const editsDir = (ctx: Ctx, repoId: string) => join(projectRuntimeDir(ctx, repoId), "edits")

export const asObject = (value: unknown): Record<string, unknown> | null =>
  typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null

/**
 * Notes that the session `key`, building `task`, changed these files (absolute, or relative to
 * `cwd`). Returns the ones inside the repository.
 */
export type EditObservation = {
  repo: { id: string; root: string }
  key: string
  task: string
  cwd: string
  paths: string[]
}

export async function recordEdits(ctx: Ctx, observation: EditObservation): Promise<string[]> {
  const { repo, key, task, cwd, paths } = observation
  const inRepo = paths
    .map((path) => relative(repo.root, isAbsolute(path) ? path : resolve(cwd, path)))
    .filter((path) => path !== "" && !path.startsWith("..") && !isAbsolute(path))
    .map((path) => path.split(sep).join("/"))
  if (inRepo.length === 0) return []
  const file = join(editsDir(ctx, repo.id), `${key}.json`)
  const now = ctx.clock.now()
  const kept = keptRecord(await readEdits(ctx, file), task, now)
  const { files, contents, commits } = kept
  for (const path of inRepo) {
    files[path] = now
    delete contents[path]
  }
  const held = await witnessed(ctx, repo.root, inRepo)
  const runs = [...kept.runs.filter((path) => !inRepo.includes(path)), ...held.runs]
  await writeRecord(ctx, repo.id, file, {
    task,
    files,
    contents: { ...contents, ...held.contents },
    runs,
    commits,
  })
  return inRepo
}

/** What a session's record still holds for `task`: its entries that have not expired. */
export function keptRecord(
  before: SessionEdits | null,
  task: string,
  now: number,
): Required<SessionEdits> {
  const files: Record<string, number> = Object.create(null)
  const contents: Record<string, string> = Object.create(null)
  const commits: Record<string, number> = Object.create(null)
  if (before?.task !== task) return { task, files, contents, runs: [], commits }
  for (const [path, at] of Object.entries(before.files))
    if (now - at < KEEP_MS) {
      files[path] = at
      const content = before.contents?.[path]
      if (typeof content === "string" && /^[a-f0-9]{64}$/.test(content)) contents[path] = content
    }
  for (const [sha, at] of Object.entries(asObject(before.commits) ?? {}))
    if (COMMIT_ID.test(sha) && typeof at === "number" && now - at < KEEP_MS) commits[sha] = at
  const runs = (before.runs ?? []).filter((path) => contents[path] !== undefined)
  return { task, files, contents, runs, commits }
}

export const COMMIT_ID = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/

export async function writeRecord(
  ctx: Ctx,
  repoId: string,
  file: string,
  record: Required<SessionEdits>,
): Promise<void> {
  const { task, files, contents, runs, commits } = record
  await ctx.fs.mkdir(editsDir(ctx, repoId))
  await ctx.fs.atomicWrite(
    file,
    `${JSON.stringify({
      task,
      files,
      ...(Object.keys(contents).length ? { contents } : {}),
      ...(runs.length ? { runs } : {}),
      ...(Object.keys(commits).length ? { commits } : {}),
    } satisfies SessionEdits)}\n`,
  )
}

/** Shell literals are hints, not native file receipts; never retain a path Git cannot identify. */
export async function recordShellEdits(ctx: Ctx, observation: EditObservation): Promise<string[]> {
  const { repo, cwd, paths } = observation
  const candidates = [
    ...new Set(
      paths.map((path) =>
        relative(repo.root, isAbsolute(path) ? path : resolve(cwd, path))
          .split(sep)
          .join("/"),
      ),
    ),
  ].filter(
    (path) => path !== "" && !path.startsWith("..") && !isAbsolute(path) && !path.includes("\0"),
  )
  if (!candidates.length) return []
  const listed = await ctx.git.run(repo.root, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...candidates.map((path) => `:(literal)${path}`),
  ])
  if (listed.code !== 0) return []
  const known = new Set(listed.stdout.split("\0").filter(Boolean))
  const missing = candidates.filter((path) => !known.has(path))
  if (missing.length) {
    const deleted = await ctx.git.run(repo.root, [
      "diff",
      "--name-only",
      "--diff-filter=D",
      "-z",
      "HEAD",
      "--",
      ...missing.map((path) => `:(literal)${path}`),
    ])
    if (deleted.code === 0)
      for (const path of deleted.stdout.split("\0").filter(Boolean)) known.add(path)
  }
  return recordEdits(ctx, {
    ...observation,
    cwd: repo.root,
    paths: candidates.filter((path) => known.has(path)),
  })
}

export async function readEdits(ctx: Ctx, file: string): Promise<SessionEdits | null> {
  try {
    if (!ctx.fs.readRegularFile) return null
    const bytes = await ctx.fs.readRegularFile(file, CONTENT_LIMIT)
    const read = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes),
    ) as Partial<SessionEdits>
    return typeof read.task === "string" && asObject(read.files) !== null
      ? (read as SessionEdits)
      : null
  } catch {
    return null
  }
}
