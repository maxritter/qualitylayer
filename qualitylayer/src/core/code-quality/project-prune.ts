// Pruning stale and inactive checkout folders under ~/.qualitylayer/quality/projects.

import { basename, dirname, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { QUALITY_PROJECTS_MAX } from "../home-caps.ts"
import { realLocation } from "../install/manifest.ts"
import { readJson, type Stored } from "./project-config.ts"

const PROJECT_ID_RE = /^[a-f0-9]{24}$/
/** A checkout that only ever queued edits never wrote where it stands; its queue is dead after a week. */
const QUEUE_ONLY_MS = 7 * 24 * 60 * 60 * 1000
const REPORT_FILES = ["structure.json", "duplication.json", "metrics.json", "lint.json"] as const

export class QualityStoreFullError extends Error {
  constructor(limit: number) {
    const keep = Math.max(1, limit - 10)
    super(
      `QualityLayer already stores quality data for ${limit} active checkouts. Run qualitylayer quality prune --keep ${keep} to remove the oldest inactive checkouts, then retry.`,
    )
    this.name = "QualityStoreFullError"
  }
}

type QualityPruneResult = {
  removed: number
  remaining: number
  limit: number
}

export function qualityProjectsBase(ctx: Ctx): string {
  const home = join(realLocation(dirname(ctx.home)), basename(ctx.home))
  return join(home, "quality", "projects")
}

async function readFolderMeta(
  ctx: Ctx,
  folder: string,
): Promise<{ root: string | null; updatedAt: number }> {
  let root: string | null = null
  let updatedAt = 0
  for (const name of REPORT_FILES) {
    const stored = await readJson<Stored>(ctx, join(folder, name))
    if (!stored?.report) continue
    if (root === null && typeof stored.report.root === "string" && stored.report.root !== "") {
      root = stored.report.root
    }
    const at = stored.report.capturedAt ?? 0
    if (at > updatedAt) updatedAt = at
  }
  if (updatedAt === 0)
    for (const path of [folder, join(folder, "hooks")])
      updatedAt = Math.max(updatedAt, (await ctx.fs.stat?.(path).catch(() => null))?.mtimeMs ?? 0)
  return { root, updatedAt }
}

async function listProjectIds(ctx: Ctx, base: string): Promise<string[]> {
  if (!(await ctx.fs.exists(base))) return []
  const entries = await ctx.fs.readdir(base)
  return entries.filter((name) => PROJECT_ID_RE.test(name)).sort((a, b) => a.localeCompare(b))
}

export async function pruneQualityProjects(
  ctx: Ctx,
  options: { keep?: number; excludeId?: string } = {},
): Promise<QualityPruneResult> {
  const base = qualityProjectsBase(ctx)
  const ids = await listProjectIds(ctx, base)
  const active: { id: string; folder: string; updatedAt: number }[] = []
  let removedGone = 0

  for (const id of ids) {
    const folder = join(base, id)
    if (id === options.excludeId) {
      active.push({ id, folder, updatedAt: Number.MAX_SAFE_INTEGER })
      continue
    }
    const { root, updatedAt } = await readFolderMeta(ctx, folder)
    const gone =
      root === null
        ? ctx.clock.now() - updatedAt > QUEUE_ONLY_MS &&
          !(await ctx.fs.exists(join(folder, "controls.json")))
        : !(await ctx.fs.exists(root))
    if (gone) {
      await ctx.fs.remove(folder)
      removedGone++
      continue
    }
    active.push({ id, folder, updatedAt })
  }

  let removedInactive = 0
  if (options.keep !== undefined && active.length > options.keep) {
    const candidates = active
      .filter((entry) => entry.id !== options.excludeId)
      .sort((a, b) => a.updatedAt - b.updatedAt)
    const excess = active.length - options.keep
    for (const entry of candidates.slice(0, excess)) {
      await ctx.fs.remove(entry.folder)
      removedInactive++
    }
  }

  const remaining = Math.max(0, active.length - removedInactive)
  return {
    removed: removedGone + removedInactive,
    remaining,
    limit: QUALITY_PROJECTS_MAX,
  }
}
