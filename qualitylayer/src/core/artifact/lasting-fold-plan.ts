import { join } from "node:path"
import { ok, type Result } from "../../ctx.ts"
import type { FoldConflict, FoldPage, FoldPreview } from "./format.ts"
import { loadFoldContext } from "./lasting-fold-base.ts"
import { type FileWitness, witness } from "./lasting-fold-io.ts"
import { type PagePlanContext, planFoldPage } from "./lasting-fold-page.ts"
import type { Draft, WriteTask } from "./lasting-write.ts"

/** Other open tasks drafting on the same page of an artifact: asked by the fold's preview. */
export type OtherDrafts = (
  artifact: string,
  page: string,
) => Promise<{ id: string; title: string }[]>

export type FoldPlan = {
  preview: FoldPreview
  draft: Draft
  lasting: { name: string; dir: string; folder: string; stored: boolean }
  /** Per page: the files to write into the lasting artifact's folder (the page first). */
  copies: Map<string, { from: string; rel: string }[]>
  inputs: Map<string, FileWitness>
  guards: Map<string, Set<string>>
  metadata: Set<string>
  pairs: Map<string, { from: string; rel: string }[]>
}

export type Inspector = (path: string, files?: Set<string>) => Promise<string | null>

function makeInspector(inputs: FoldPlan["inputs"], metadata: FoldPlan["metadata"]): Inspector {
  return async (path: string, files = metadata) => {
    files.add(path)
    let state = inputs.get(path)
    if (!state) {
      state = await witness(path)
      inputs.set(path, state)
    }
    return state.blob
  }
}

export async function planFold(
  task: WriteTask,
  draftName: string,
  others: OtherDrafts,
): Promise<Result<FoldPlan>> {
  const inputs: FoldPlan["inputs"] = new Map()
  const metadata: FoldPlan["metadata"] = new Set()
  const inspect = makeInspector(inputs, metadata)
  const loaded = await loadFoldContext(task, draftName, inputs, inspect)
  if (!loaded.ok) return loaded
  const { draft, on, lasting } = loaded.data
  const pages: FoldPage[] = []
  const conflicts: FoldConflict[] = []
  const copies: FoldPlan["copies"] = new Map()
  const guards: FoldPlan["guards"] = new Map()
  const pairs: FoldPlan["pairs"] = new Map()
  const pageCtx: PagePlanContext = { draft, on, lastingDir: lasting.dir, inspect, others }
  for (const { file, page } of draft.pages) {
    if (on.page !== undefined && page !== on.page) continue
    const guard = new Set<string>()
    const pagePairs = [{ from: join(draft.dir, file), rel: page }]
    guards.set(page, guard)
    pairs.set(page, pagePairs)
    const outcome = await planFoldPage(pageCtx, { file, page, guard, pairs: pagePairs })
    if (outcome === null) continue
    pages.push(outcome.foldPage)
    if (outcome.copies) copies.set(page, outcome.copies)
    conflicts.push(...outcome.conflicts)
  }
  return ok({
    preview: {
      draft: draftName,
      artifact: on.artifact,
      project: task.repoId,
      folder: lasting.folder,
      message: `artifact: fold ${draftName} into ${on.artifact} (${task.title})`,
      pages,
      conflicts,
    },
    draft,
    lasting: {
      name: lasting.name,
      dir: lasting.dir,
      folder: lasting.folder,
      stored: lasting.stored === true,
    },
    copies,
    inputs,
    guards,
    metadata,
    pairs,
  })
}
