// What opening this version does to the copy that is here, in words.

import type { KnownShare, ShareOver } from "../../core/share/types.ts"

export type Version = "new" | "copy"

/** It came back to the task it was shared from. */
const isReturned = (copy: KnownShare): boolean => copy.kind === "task" && copy.page !== undefined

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

const STANDS: Record<KnownShare["relation"], (round: number) => string> = {
  same: () => "This version is here already",
  newer: (round) => `Version ${round} is here`,
  older: (round) => `Version ${round} is here, newer than this one`,
  other: (round) => `Version ${round} is here, with changes of its own`,
}

/** How the copy that is here stands to the version that came. */
export const standing = ({ relation, round }: KnownShare): string => STANDS[relation](round)

/** The folder of a copy that keeps it when a new version comes; undefined for any other. */
const stayingFolder = (copy: KnownShare): string | undefined =>
  copy.kind === "artifact" && copy.earlier === "stays"
    ? copy.file.replace(/^(?:.*\/)?artifacts\//, "").split("/")[0]
    : undefined

/** What is here, and what happens to it once this version, number `round`, is opened. */
export function copyWords(copy: KnownShare, version: Version, round: number | null): string {
  if (copy.relation === "same" && !copy.changedHere) return "This version is here already."
  const stays = "It stays as it is."
  const folder = stayingFolder(copy)
  if (version === "new" && folder !== undefined)
    return `${copy.changedHere ? "Your changed version" : "Version"} ${copy.round} stays in “${folder}”. ${round === null ? "This one" : `Version ${round}`} gets a folder of its own.`
  if (isReturned(copy) && copy.changedHere)
    return `Version ${copy.round} is here, and you changed it since. ${version === "copy" ? stays : "Your page is kept in History."}`
  if (version === "new" && copy.relation === "newer" && round !== null) {
    const inTask = copy.task ? " in this task" : ""
    const old = `${copy.changedHere ? "Your changed version" : "Version"} ${copy.round}`
    return `Version ${round} replaces version ${copy.round}${inTask}. ${keptWords(old, copy)}`
  }
  const changed = copy.changedHere && copy.relation !== "other" ? ", changed since" : ""
  const then = version === "copy" ? stays : keptWords("It", copy)
  return `${standing(copy)}${changed}. ${then}`
}
