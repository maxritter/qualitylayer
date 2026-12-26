// Which copy of a shared page is in a project already, and what opening this version does to it.

import type { KnownShare, ShareOver, SharePreview } from "../../core/share/types.ts"

export type Way = "plan" | "page"
export type Version = "new" | "copy"

const takesPlace = (known: KnownShare, way: Way): boolean =>
  way === "plan" ? known.kind === "task" && known.replace : known.kind === "artifact"

/** The copy this version can take the place of. */
export const copyHere = (
  { known }: SharePreview,
  project: string | undefined,
  way: Way,
): KnownShare | undefined => known.find((each) => each.project === project && takesPlace(each, way))

/** The project whose copy this version is for: the one asked for, one that can take it, else any. */
export const copyProject = ({ known }: SharePreview, asked: string | undefined) => {
  const newer = known.filter(({ relation }) => relation === "newer")
  return (
    known.find(({ project }) => project === asked) ??
    newer.find((each) => each.kind === "artifact" || each.replace) ??
    newer[0] ??
    known[0]
  )?.project
}

const STANDS: Record<KnownShare["relation"], (round: number) => string> = {
  same: () => "This version is here already",
  newer: (round) => `Version ${round} is here`,
  older: (round) => `Version ${round} is here, newer than this one`,
  other: (round) => `Version ${round} is here, with changes of its own`,
}

/** A task of this plan that takes no other version of it: its own plan, or one past Plan. */
export const taskBeside = ({ known }: SharePreview, project: string | undefined) =>
  known.find((each) => each.project === project && each.kind === "task" && !each.replace)

export const besideWords = (task: KnownShare): string =>
  `${STANDS[task.relation](task.round)}, in “${task.title}”. This starts a task of its own.`

/** An older page never goes over a newer one unless the person says so. */
export const firstVersion = (copy: KnownShare | undefined): Version =>
  copy?.relation === "older" ? "copy" : "new"

export function overCopy(copy: KnownShare): ShareOver {
  if (copy.kind === "task") return { plan: copy.task }
  return { artifact: copy.file, ...(copy.task ? { task: copy.task } : {}) }
}

function keptWords(copy: KnownShare, version: Version): string {
  if (version === "copy") return "It stays as it is."
  if (copy.kind === "task") return "The task keeps it beside this one."
  return copy.earlier === "history"
    ? "It is kept in History."
    : "It is kept as an artifact beside it."
}

/** What is here, and what happens to it. */
export function copyWords(copy: KnownShare, version: Version): string {
  if (copy.relation === "same" && !copy.changedHere) return "This version is here already."
  const changed = copy.changedHere && copy.relation !== "other" ? ", changed since" : ""
  return `${STANDS[copy.relation](copy.round)}${changed}. ${keptWords(copy, version)}`
}
