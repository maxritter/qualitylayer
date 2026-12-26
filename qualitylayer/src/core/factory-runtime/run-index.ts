// The project's index of pinned runs: which directory holds a run, and every run of one factory.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { FactoryRef, ResolvedFactoryRun } from "../../factory-contracts.ts"
import { projectRuntimeDir } from "../paths.ts"
import { assertSafeRuntimeId, factoryLockPath, factoryRunsDir } from "./paths.ts"
import { readFactoryPin } from "./pin-record.ts"

type RunIndexEntry = {
  runId: string
  projectId: string
  checkoutId: string
  factoryId: string
  taskSlug: string | null
  runDir: string
  updatedAt: number
}

export async function writeRunIndexEntry(
  ctx: Ctx,
  run: ResolvedFactoryRun,
  runDir: string,
): Promise<void> {
  const indexDir = factoryRunsDir(ctx, run.projectId)
  await ctx.fs.mkdir(indexDir)
  const indexPath = join(indexDir, `${assertSafeRuntimeId(run.runId, "runId")}.index.json`)
  const entry: RunIndexEntry = {
    runId: run.runId,
    projectId: run.projectId,
    checkoutId: run.checkoutId,
    factoryId: run.factoryId,
    taskSlug: run.taskSlug,
    runDir,
    updatedAt: run.updatedAt,
  }
  await ctx.fs.atomicWrite(indexPath, `${JSON.stringify(entry, null, 2)}\n`)
}

/** The runtime folder of every task of a project, with or without a pinned run. */
async function taskRunDirs(ctx: Ctx, projectId: string): Promise<string[]> {
  const tasksDir = join(projectRuntimeDir(ctx, projectId), "tasks")
  if (!(await ctx.fs.exists(tasksDir))) return []
  return (await ctx.fs.readdir(tasksDir)).map((slug) => join(tasksDir, slug))
}

/** Where the index says a run is; null when it has no entry that still holds a pin. */
async function indexedRunDir(ctx: Ctx, projectId: string, runId: string): Promise<string | null> {
  const indexPath = join(
    factoryRunsDir(ctx, projectId),
    `${assertSafeRuntimeId(runId, "runId")}.index.json`,
  )
  if (!(await ctx.fs.exists(indexPath))) return null
  try {
    const { runDir } = JSON.parse(await ctx.fs.readFile(indexPath)) as Partial<RunIndexEntry>
    const holdsPin = typeof runDir === "string" && (await ctx.fs.exists(factoryLockPath(runDir)))
    return holdsPin ? runDir : null
  } catch {
    return null
  }
}

/** Locate the run directory for a given `(projectId, runId)`. */
export async function locateFactoryRunDir(
  ctx: Ctx,
  projectId: string,
  runId: string,
): Promise<string | null> {
  const indexed = await indexedRunDir(ctx, projectId, runId)
  if (indexed !== null) return indexed
  for (const candidate of await taskRunDirs(ctx, projectId)) {
    try {
      const pin = await readFactoryPin(ctx, candidate)
      if (pin?.run.runId === runId) return candidate
    } catch {
      // Ignore invalid/unrelated task folders.
    }
  }
  return null
}

/** The run directories the index names for one factory; without a checkout, those of every checkout. */
async function indexedDirsOf(ctx: Ctx, ref: FactoryRef): Promise<string[]> {
  const indexDir = factoryRunsDir(ctx, ref.projectId)
  if (!(await ctx.fs.exists(indexDir))) return []
  const dirs: string[] = []
  for (const name of await ctx.fs.readdir(indexDir)) {
    if (!name.endsWith(".index.json")) continue
    try {
      const entry = JSON.parse(
        await ctx.fs.readFile(join(indexDir, name)),
      ) as Partial<RunIndexEntry>
      if (isRunOf(entry, ref) && typeof entry.runDir === "string") dirs.push(entry.runDir)
    } catch {
      // Skip corrupt index entries without hiding healthy runs.
    }
  }
  return dirs
}

const isRunOf = (run: { factoryId?: string; checkoutId?: string }, ref: FactoryRef): boolean =>
  run.factoryId === ref.factoryId && (!ref.checkoutId || run.checkoutId === ref.checkoutId)

/** List all pinned runs matching a checkout-scoped `FactoryRef`, newest first. */
export async function listFactoryRuns(ctx: Ctx, ref: FactoryRef): Promise<ResolvedFactoryRun[]> {
  const seen = new Map<string, ResolvedFactoryRun>()
  const dirs = [...(await indexedDirsOf(ctx, ref)), ...(await taskRunDirs(ctx, ref.projectId))]
  // A folder both name is read once, and again when its first read failed.
  const read = new Set<string>()
  for (const dir of dirs) {
    if (read.has(dir)) continue
    try {
      const run = (await readFactoryPin(ctx, dir))?.run
      read.add(dir)
      if (run?.projectId === ref.projectId && isRunOf(run, ref)) seen.set(run.runId, run)
    } catch {
      // Skip corrupt pins.
    }
  }
  return [...seen.values()].sort((a, b) => b.createdAt - a.createdAt)
}
