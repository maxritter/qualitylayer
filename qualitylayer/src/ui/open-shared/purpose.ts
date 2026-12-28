// What a shared page can be for, the copies here it is a version of, and what is chosen first. Nothing
// newer here, and nothing the person changed, is replaced unless they say so.

import { type SharedNoun, sharedNoun } from "../../core/share/page-nouns.ts"
import type { KnownShare, SharePreview } from "../../core/share/types.ts"
import { overCopy, standing, type Version } from "./copies.ts"

export type Purpose = "update" | "start" | "keep"

/** A task that has an earlier version of the page. `closed`: why it takes this one no more, or "". */
/** `id` tells the copy: a task can have the page more than once. */
export type TaskCopy = { id: string; title: string; copy: KnownShare; closed?: string }

const copyId = (copy: KnownShare): string => JSON.stringify(overCopy(copy))

function taskCopy(copy: KnownShare): TaskCopy[] {
  if (copy.task === undefined) return []
  if (copy.kind === "artifact") {
    const { taskTitle: title = copy.title, why } = copy
    return [{ id: copyId(copy), title, copy, ...(why === undefined ? {} : { closed: why }) }]
  }
  return [
    {
      id: copyId(copy),
      title: copy.title,
      copy,
      ...(copy.replace ? {} : { closed: copy.why ?? "" }),
    },
  ]
}

const taskCopies = ({ known }: Pick<SharePreview, "known">): TaskCopy[] => known.flatMap(taskCopy)

/** The tasks this version can go into, the one of `project` first. A version that is there already goes nowhere. */
export const takers = (preview: Pick<SharePreview, "known">, project?: string): TaskCopy[] =>
  taskCopies(preview)
    .filter(({ copy, closed }) => closed === undefined && copy.relation !== "same")
    .sort((a, b) => Number(b.copy.project === project) - Number(a.copy.project === project))

/** The project's own copy, which a new version can take the place of. */
export const artifactHere = ({ known }: SharePreview, project: string | undefined) =>
  known.find((each) => each.kind === "artifact" && !each.task && each.project === project)

/** The project a copy is in: the one asked for, else the first. */
export const copyProject = ({ known }: SharePreview, asked: string | undefined) =>
  (known.find(({ project }) => project === asked) ?? known[0])?.project

const isSame = (copy: KnownShare) => copy.relation === "same"
const isChanged = ({ changedHere, relation }: KnownShare) => changedHere || relation === "other"
const isNext = (copy: KnownShare) => copy.relation === "newer" && !copy.changedHere
const isHere = (copy: KnownShare) => copy.relation === "same" && !copy.changedHere

export const firstVersion = (copy: KnownShare | undefined): Version =>
  copy === undefined || isHere(copy) || isNext(copy) ? "new" : "copy"

export function firstPurpose(preview: SharePreview, project?: string): Purpose {
  const [task] = takers(preview, project)
  if (task) return isNext(task.copy) ? "update" : "start"
  const noun = sharedNoun(preview)
  if (noun === "plan") return "start"
  return noun === "design" && !preview.known.some((copy) => copy.task === undefined)
    ? "start"
    : "keep"
}

function taskStands({ title, copy, closed }: TaskCopy): string {
  const where = `in “${title}” (${copy.projectName})`
  if (closed !== undefined || copy.relation === "same")
    return `${standing(copy)}, ${where}. ${closed ?? ""}`.trim()
  if (isChanged(copy)) return `You changed it ${where} since. Another task leaves yours as it is.`
  if (copy.relation === "older")
    return `${standing(copy)}, ${where}. Another task leaves it as it is.`
  return ""
}

/** What the person should know of the copies here before they choose, with what is suggested for it. */
export function standsWords(
  preview: SharePreview,
  project?: string,
  chosen?: TaskCopy,
): string | null {
  // A task that takes this version no more says why, before one that has it already.
  const closed = taskCopies(preview).sort((a, b) => Number(isSame(a.copy)) - Number(isSame(b.copy)))
  const [task] = [...(chosen ? [chosen] : takers(preview, project)), ...closed]
  if (task) return taskStands(task) || null
  const copy = artifactHere(preview, copyProject(preview, project))
  if (copy === undefined || isHere(copy) || isNext(copy)) return null
  return isChanged(copy)
    ? "You changed it here since. A separate copy leaves yours as it is."
    : `${standing(copy)}. A separate copy leaves it as it is.`
}

const STARTS: Record<SharedNoun, string> = {
  plan: "An agent fits it to your project. You approve it before any code.",
  design: "An agent plans how to build this design. You approve the Plan first.",
  review: "An agent plans the fixes. You approve the Plan first.",
  result: "An agent plans what comes next. You approve the Plan first.",
  page: "An agent reads it and plans the change you describe.",
}
export type PurposeOption = { id: Purpose; title: string; text: string }

export function purposeOptions(preview: SharePreview, task: TaskCopy | undefined): PurposeOption[] {
  const noun = sharedNoun(preview)
  const keep: PurposeOption = {
    ...{ id: "keep", title: "Keep as an artifact" },
    text: "Saved in a project, to read, change and share.",
  }
  if (task === undefined) {
    const title = noun === "plan" ? "Start from this plan" : "Start a task"
    return [{ id: "start", title, text: STARTS[noun] }, keep]
  }
  const { title, copy } = task
  return [
    { id: "update", title: "Update its task", text: `“${title}” in ${copy.projectName}` },
    {
      ...{ id: "start", title: "Start another task" },
      text: "In any project. The one you have stays as it is.",
    },
    keep,
  ]
}
