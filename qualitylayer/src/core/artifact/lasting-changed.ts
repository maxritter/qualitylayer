// Which pages of a task's draft differ from the lasting artifact it began from: what a check looks at.

import { readdir } from "node:fs/promises"
import { join } from "node:path"
import { packPage } from "../../server/artifact-pack.ts"
import { DESIGN_ENTRY, type DraftOn } from "./format.ts"
import { readLasting } from "./lasting.ts"
import { fileBlobId } from "./lasting-cache.ts"
import { type Draft, readDraft, safeRel, type WriteTask } from "./lasting-write.ts"

async function designTreeFiles(dir: string): Promise<string[]> {
  const out: string[] = ["tokens.json", "fixtures.json"]
  for (const sub of ["components", "flows", "screens"]) {
    const entries = await readdir(join(dir, sub)).catch(() => [])
    for (const name of entries) if (name.endsWith(".json")) out.push(`${sub}/${name}`)
  }
  return out.filter(safeRel)
}

/** The files a page uses; a design's entry uses its whole tree. */
async function dependencyFiles(draft: Draft, file: string): Promise<string[]> {
  if (draft.config === null) return []
  if (file === DESIGN_ENTRY) return designTreeFiles(draft.dir)
  const used = await packPage(draft.dir, file)
  return used.ok ? used.data.files.filter(safeRel) : []
}

/** Whether the draft changed a file since it was copied; without a base, whether the two differ. */
async function changed(on: DraftOn, rel: string, mine: string, theirs: string): Promise<boolean> {
  const now = await fileBlobId(mine)
  if (now === null || now === (await fileBlobId(theirs))) return false
  return on.base?.[rel] !== now
}

/** The draft's changed pages, by their file; null for a draft of nothing lasting in this project. */
export async function changedDraftPages(task: WriteTask, name: string): Promise<string[] | null> {
  const read = await readDraft(task, name)
  if (!read.ok || read.data.draftOn === null) return null
  const { data: draft } = read
  const on = read.data.draftOn
  if ((on.project ?? task.repoId) !== task.repoId) return null
  const lasting = await readLasting(task.repoRoot, on.artifact)
  if (!lasting.ok) return null
  const found: string[] = []
  for (const { file, page } of draft.pages) {
    if (on.page !== undefined && page !== on.page) continue
    const files = [{ from: file, rel: page }]
    for (const rel of await dependencyFiles(draft, file)) files.push({ from: rel, rel })
    for (const { from, rel } of files)
      if (await changed(on, rel, join(draft.dir, from), join(lasting.data.dir, rel))) {
        found.push(file)
        break
      }
  }
  return found
}
