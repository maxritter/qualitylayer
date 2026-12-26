// The copies of a shared page that are on this computer already, and how the one that came stands to
// each of them.

import type { Bundle } from "../core/share/bundle.ts"
import { earlierGoes } from "../core/share/earlier.ts"
import { relationOf } from "../core/share/lineage.ts"
import { isLibraryPage, type SharedPage, sharedPages } from "../core/share/records.ts"
import type { KnownShare } from "../core/share/types.ts"
import { readAdoption } from "../core/task/adoption.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { listProjects } from "./api-projects.ts"
import type { Project } from "./api-types.ts"
import { currentVersion, holdsStill, type ShareTarget } from "./share-page.ts"
import { targetOfRecord } from "./share-target.ts"

/** Whether the copy here holds more than it did when it was shared or opened. */
async function changedHere(ctx: Ctx, target: ShareTarget, record: SharedPage) {
  const content = record.opened ?? record.content
  if (content === "") return false
  const now = await currentVersion(ctx, target).catch(() => null)
  return now?.ok === true && !holdsStill(now.data, content)
}

/**
 * The place of a copy a version can be put over; null when it is gone. One in the Library belongs to
 * the repository: nothing that came from outside is written over it.
 */
async function placeOf(ctx: Ctx, project: Project, { page }: SharedPage, bundle: Bundle) {
  if (isLibraryPage(page)) return null
  const found = await targetOfRecord(ctx, project, page)
  if (found === null) return null
  const { target, task } = found
  if ("artifact" in target) {
    const { file } = target.artifact.entry
    const at = {
      ...{ kind: "artifact" as const, file },
      earlier: await earlierGoes(target.artifact, bundle.files),
      ...(task ? { task: taskIdOf(task) } : {}),
    }
    return { target, at }
  }
  const replace =
    target.stop.kind === "plan" &&
    target.stop.task.stage === "plan" &&
    (await readAdoption(ctx, target.stop.task))?.source.kind === "shared"
  return { target, at: { kind: "task" as const, task: taskIdOf(target.stop.task), replace } }
}

export const taskIdOf = (task: Task) => `${task.repoId}~${task.slug}`

async function knownIn(ctx: Ctx, project: Project, bundle: Bundle): Promise<KnownShare[]> {
  const { lineage } = bundle
  const known: KnownShare[] = []
  for (const record of await sharedPages(ctx, project.id)) {
    if (record.lineage.id !== lineage.id) continue
    const place = await placeOf(ctx, project, record, bundle)
    if (place === null) continue
    known.push({
      project: project.id,
      projectName: project.name,
      title: record.title,
      round: record.lineage.round,
      relation: relationOf(lineage, record.lineage),
      changedHere: await changedHere(ctx, place.target, record),
      ...place.at,
    })
  }
  return known
}

/** Every copy of the same page in the projects of this computer. */
export async function knownCopies(ctx: Ctx, bundle: Bundle | null): Promise<KnownShare[]> {
  if (bundle === null) return []
  const found = await Promise.all(
    (await listProjects(ctx)).map((project) => knownIn(ctx, project, bundle)),
  )
  return found.flat()
}
