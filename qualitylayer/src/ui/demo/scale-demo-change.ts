// The change, the drafts and the records of the task of `?scale=large` (scale-demo-task.ts).

import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"
import type { DocEntry } from "../../server/api.ts"
import type { Api, Changes } from "../api.ts"
import { LARGE } from "./scale-counts.ts"
import { changesOf } from "./small-changes.ts"
import { demoWalkthrough } from "./task/walkthrough.ts"

export const times = <T>(count: number, make: (at: number) => T): T[] =>
  Array.from({ length: count }, (_, at) => make(at))

/** Where each file of the large change began: a clone's diff is its original's. */
export const ORIGIN = new Map<string, string>()

function variantPath(path: string, round: number): string {
  if (round === 0) return path
  const at = path.lastIndexOf("/")
  return at < 0 ? `v${round + 1}-${path}` : `${path.slice(0, at)}/v${round + 1}${path.slice(at)}`
}

/**
 * The large change: the demo's own files, then more of the same kind. Every task of the large world shows this one
 * change, so it is whole even while the demo's own task has built only part of it.
 */
export function scaleWalkthrough(walk: Walkthrough): Walkthrough {
  const base = demoWalkthrough().files
  const files = times(LARGE.changedFiles, (at): WalkFile => {
    const from = base[at % base.length] as WalkFile
    const path = variantPath(from.path, Math.floor(at / base.length))
    ORIGIN.set(path, from.path)
    return { ...structuredClone(from), path }
  })
  return { ...walk, files }
}

/** The same files as the Files tab reads them. */
export const scaleChanges = (base: Changes, walk: Walkthrough): Changes => ({
  ...base,
  files: changesOf(walk).files,
})

/** The big list of the Files tab's drafts: the demo's own, then more of the same kind. */
export async function scaleArtifacts(base: ReturnType<Api["taskArtifacts"]>) {
  const found = await base
  const last = found.task.at(-1)
  if (last === undefined || found.task.length >= 12) return found
  return {
    ...found,
    task: [
      ...found.task,
      ...times(12 - found.task.length, (at) => ({
        ...structuredClone(last),
        name: `${last.name}-${at + 2}`,
        file: last.file.replace(/(\.html)?$/, `-${at + 2}$1`),
        title: `${last.title} · version ${at + 2}`,
        pages: undefined,
      })),
    ],
  }
}

export const LARGE_RECORDS: DocEntry[] = times(
  40,
  (at): DocEntry => ({
    name: `records/${at % 2 === 0 ? "it" : "checks"}-${Math.floor(at / 2) + 1}-run-${at + 1}.txt`,
    label: `Run ${at + 1}`,
    exists: true,
    status: "",
    approved: false,
  }),
)
