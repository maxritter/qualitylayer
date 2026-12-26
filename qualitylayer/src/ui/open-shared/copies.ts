// Which copy of a shared page is in a project already, and what opening this version does to it.

import type { KnownShare, ShareOver, SharePreview } from "../../core/share/types.ts"

export type Way = "plan" | "page"
export type Version = "new" | "copy"

/** The task whose own page, or whose plan to start from, this version can take the place of. */
const taskHere = ({ known }: SharePreview, project: string | undefined) =>
  known.find((each) => each.project === project && each.kind === "task" && each.replace)

/** The copy this version can take the place of. A page of a task goes back to it before anything else. */
export function copyHere(
  preview: SharePreview,
  project: string | undefined,
  way: Way,
): KnownShare | undefined {
  if (way === "plan") return taskHere(preview, project)
  return (
    (preview.kind === "plan" ? undefined : taskHere(preview, project)) ??
    preview.known.find((each) => each.project === project && each.kind === "artifact")
  )
}

/** It came back to the task it was shared from. */
export const isReturned = (copy: KnownShare | undefined): boolean =>
  copy?.kind === "task" && copy.page !== undefined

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

/** A task of this page that does not take this version. */
export const taskBeside = ({ known }: SharePreview, project: string | undefined) =>
  known.find((each) => each.project === project && each.kind === "task" && !each.replace)

export function besideWords(task: KnownShare, starts: boolean): string {
  const where = `${STANDS[task.relation](task.round)}, in “${task.title}”.`
  if (task.kind === "task" && task.why) return `${where} ${task.why}`
  return `${where} ${starts ? "This starts a task of its own." : "This is kept as an artifact."}`
}

/** An older page never goes over a newer one unless the person says so. */
export const firstVersion = (copy: KnownShare | undefined): Version =>
  copy?.relation === "older" ? "copy" : "new"

export function overCopy(copy: KnownShare): ShareOver {
  if (copy.kind === "task")
    return copy.page ? { page: copy.page, task: copy.task } : { plan: copy.task }
  return { artifact: copy.file, ...(copy.task ? { task: copy.task } : {}) }
}

function keptWords(what: string, copy: KnownShare): string {
  if (copy.kind === "task" && !copy.page) return `${what} is kept.`
  return copy.kind === "task" || copy.earlier === "history"
    ? `${what} is kept in History.`
    : `${what} is kept as an artifact beside it.`
}

/** What is here, and what happens to it once this version, number `round`, is opened. */
export function copyWords(copy: KnownShare, version: Version, round: number | null): string {
  if (copy.relation === "same" && !copy.changedHere) return "This version is here already."
  const stays = "It stays as it is."
  if (isReturned(copy) && copy.changedHere)
    return `Version ${copy.round} is here, and you changed it since. ${version === "copy" ? stays : "Your page is kept in History."}`
  if (version === "new" && copy.relation === "newer" && round !== null) {
    const here = copy.kind === "task" ? " in this task" : ""
    const old = `${copy.changedHere ? "Your changed version" : "Version"} ${copy.round}`
    return `Version ${round} replaces version ${copy.round}${here}. ${keptWords(old, copy)}`
  }
  const changed = copy.changedHere && copy.relation !== "other" ? ", changed since" : ""
  const then = version === "copy" ? stays : keptWords("It", copy)
  return `${STANDS[copy.relation](copy.round)}${changed}. ${then}`
}
