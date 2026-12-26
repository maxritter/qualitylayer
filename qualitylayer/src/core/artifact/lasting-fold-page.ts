// What one page of a draft brings to its lasting artifact: the page, the files it uses, the conflicts.
import { readdir } from "node:fs/promises"
import { join } from "node:path"
import {
  DESIGN_ENTRY,
  type DraftOn,
  type FoldConflict,
  type FoldPage,
  LASTING_ARTIFACTS,
  TASK_ARTIFACTS,
} from "./format.ts"
import type { Inspector, OtherDrafts } from "./lasting-fold-plan.ts"
import { type Draft, safeRel } from "./lasting-write.ts"
import { packArtifactPage } from "./pack.ts"

function classifyBaseConflict(
  began: string | undefined,
  now: string | null,
): "removed" | "changed" | "exists" | null {
  if (began !== undefined && now === null) return "removed"
  if (began !== undefined && now !== began) return "changed"
  if (began === undefined && now !== null) return "exists"
  return null
}

export type PagePlanContext = {
  draft: Draft
  on: DraftOn
  lastingDir: string
  inspect: Inspector
  others: OtherDrafts
}

type PageToPlan = {
  file: string
  page: string
  /** Every path looked at for this page, held against a change until the fold is written. */
  guard: Set<string>
  /** The page and its files, each with the draft's own copy. */
  pairs: { from: string; rel: string }[]
}

async function listDesignTreeFiles(dir: string): Promise<string[]> {
  const out: string[] = ["tokens.json", "fixtures.json"]
  for (const sub of ["components", "flows", "screens"]) {
    const entries = await readdir(join(dir, sub)).catch(() => [])
    for (const name of [...entries].sort((a, b) => a.localeCompare(b))) {
      if (name.endsWith(".json")) out.push(`${sub}/${name}`)
    }
  }
  return out.filter(safeRel)
}

/** The files a page uses; a design's entry uses its whole tree. */
async function dependencyFiles({ draft }: PagePlanContext, file: string): Promise<string[]> {
  if (draft.config === null) return []
  if (file === DESIGN_ENTRY) return listDesignTreeFiles(draft.dir)
  const used = await packArtifactPage(draft.dir, file, async () => "")
  return used.ok ? used.data.files.filter(safeRel) : []
}

/** Whether the draft changed a file since it was copied; without a base, whether the two differ. */
function changedInDraft(on: DraftOn, rel: string, mine: string, now: string | null): boolean {
  if (on.base === undefined) return mine !== now
  const began = on.base[rel]
  return began === undefined || mine !== began
}

/** What the lasting artifact did to a file since the draft copied it; a draft without a base knows none. */
function baseConflict(on: DraftOn, rel: string, now: string | null) {
  return on.base === undefined ? null : classifyBaseConflict(on.base[rel], now)
}

async function collectChangedDependencies(
  ctx: PagePlanContext,
  { file, page, guard, pairs }: PageToPlan,
): Promise<{ files: string[]; conflicts: FoldConflict[] }> {
  const files: string[] = []
  const conflicts: FoldConflict[] = []
  for (const rel of await dependencyFiles(ctx, file)) {
    const from = join(ctx.draft.dir, rel)
    pairs.push({ from, rel })
    const mine = await ctx.inspect(from, guard)
    const now = await ctx.inspect(join(ctx.lastingDir, rel), guard)
    if (mine === null || mine === now || !changedInDraft(ctx.on, rel, mine, now)) continue
    files.push(rel)
    const kind = baseConflict(ctx.on, rel, now)
    if (kind !== null) conflicts.push({ page, file: rel, kind, blocking: true })
  }
  return { files, conflicts }
}

type PlannedPageOutcome = {
  foldPage: FoldPage
  copies?: { from: string; rel: string }[]
  conflicts: FoldConflict[]
}

export async function planFoldPage(
  ctx: PagePlanContext,
  planned: PageToPlan,
): Promise<PlannedPageOutcome | null> {
  const { file, page, guard } = planned
  const mine = await ctx.inspect(join(ctx.draft.dir, file), guard)
  if (mine === null) return null
  const now = await ctx.inspect(join(ctx.lastingDir, page), guard)
  // A draft without a base (a single page that says so with a meta tag) is compared with the artifact as it is.
  const pageToWrite = mine !== now && changedInDraft(ctx.on, page, mine, now)
  const deps = await collectChangedDependencies(ctx, planned)
  const foldable = pageToWrite || deps.files.length > 0
  const written = now === null ? "new" : "changed"
  const foldPage: FoldPage = {
    page,
    status: foldable ? written : "unchanged",
    before: now === null ? null : `${LASTING_ARTIFACTS}/${ctx.on.artifact}/${page}`,
    after: `${TASK_ARTIFACTS}/${ctx.draft.name}/${file}`,
    files: deps.files,
  }
  if (!foldable) return { foldPage, conflicts: [] }
  const conflicts: FoldConflict[] = []
  const kind = pageToWrite ? baseConflict(ctx.on, page, now) : null
  if (kind !== null) conflicts.push({ page, kind, blocking: true })
  conflicts.push(...deps.conflicts)
  const also = await ctx.others(ctx.on.artifact, page)
  if (also.length > 0) conflicts.push({ page, kind: "also-drafted", blocking: false, tasks: also })
  const copies = [
    ...(pageToWrite ? [{ from: join(ctx.draft.dir, file), rel: page }] : []),
    ...deps.files.map((rel) => ({ from: join(ctx.draft.dir, rel), rel })),
  ]
  return { foldPage, copies, conflicts }
}
