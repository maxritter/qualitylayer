// The copies of a shared page that are on this computer already, and how the one that came stands to
// each of them.

import type { Bundle } from "../core/share/bundle.ts"
import { earlierGoes } from "../core/share/earlier.ts"
import type { SharedArtifact } from "../core/share/gather.ts"
import { relationOf } from "../core/share/lineage.ts"
import { isTestFolder, lockOf, sameLayout } from "../core/share/open-version.ts"
import { isLibraryPage, type SharedPage, sharedPages } from "../core/share/records.ts"
import type { KnownShare } from "../core/share/types.ts"
import { readAdoption } from "../core/task/adoption.ts"
import { isArchived } from "../core/task/archive.ts"
import { isTerminal, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import { listProjects } from "./api-projects.ts"
import type { Project } from "./api-types.ts"
import { changedSince, pageFor, type StopTarget } from "./returned-page.ts"
import { targetOfRecord } from "./share-target.ts"

/** Why this version cannot take the place of a copy that is here; null when it can. */
async function whyNot(
  ctx: Ctx,
  artifact: SharedArtifact,
  { shape }: Bundle,
  task: Task | undefined,
): Promise<string | null> {
  if (task && (isTerminal(task.stage) || (await isArchived(ctx, task))))
    return "That task is closed."
  if ((await lockOf(ctx, artifact)) !== null) return "The approved Plan shows it as it is."
  return (await sameLayout(artifact, { shape: shape === "text" ? "page" : shape }))
    ? null
    : "This version is laid out differently."
}

/**
 * The place of a copy a version can be put over; null when it is gone. One in the Library belongs to
 * the repository: nothing that came from outside is written over it.
 */
async function placeOf(ctx: Ctx, project: Project, record: SharedPage, bundle: Bundle) {
  const { page } = record
  if (isLibraryPage(page)) return null
  const found = await targetOfRecord(ctx, project, page)
  if (found === null) return null
  const { target, task } = found
  if ("artifact" in target) {
    const { file } = target.artifact.entry
    const why = await whyNot(ctx, target.artifact, bundle, task)
    const at = {
      ...{ kind: "artifact" as const, file },
      earlier: isTestFolder(target.artifact) ? ("stays" as const) : earlierGoes(target.artifact),
      ...(task ? { task: taskIdOf(task), taskTitle: task.title } : {}),
      ...(why === null ? {} : { why }),
    }
    return { target, at }
  }
  return { target, at: await taskPlace(ctx, target, record, bundle) }
}

/** Into a task: over the plan it started from, or over its own page when that came back. */
async function taskPlace(ctx: Ctx, target: StopTarget, record: SharedPage, bundle: Bundle) {
  const { task, stop, kind } = target.stop
  const at = { kind: "task" as const, task: taskIdOf(task), title: task.title }
  const adopted = kind === "plan" ? await readAdoption(ctx, task) : null
  // Until this task shares its own page, the next version is one of the plan it started from.
  if (adopted?.source.kind === "shared" && adopted.lineage?.revision === record.lineage.revision)
    return { ...at, replace: task.stage === "plan" && !(await isArchived(ctx, task)) }
  const found = await pageFor(ctx, target, record, bundle)
  if ("page" in found) return { ...at, replace: true, page: stop.id }
  return { ...at, replace: false, ...(found.why ? { why: found.why } : {}) }
}

export const taskIdOf = (task: Task) => `${task.repoId}~${task.slug}`

/** A copy that stayed in its folder while a later version got another one: the next goes over that one. */
const isSuperseded = (copy: KnownShare, known: readonly KnownShare[]): boolean =>
  copy.kind === "artifact" &&
  copy.earlier === "stays" &&
  known.some(
    (each) => each.kind === "artifact" && each.task === copy.task && each.round > copy.round,
  )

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
      changedHere: await changedSince(ctx, place.target, record),
      ...place.at,
    })
  }
  return known.filter((copy) => !isSuperseded(copy, known))
}

/** Every copy of the same page in the projects of this computer. */
export async function knownCopies(ctx: Ctx, bundle: Bundle | null): Promise<KnownShare[]> {
  if (bundle === null) return []
  const found = await Promise.all(
    (await listProjects(ctx)).map((project) => knownIn(ctx, project, bundle)),
  )
  return found.flat()
}
