// A new task's first Plan reply names the open tasks of the project that look like the same work,
// so the agent can reuse one, archive it or deliberately diverge before two builds write the same
// files. Cheap on purpose: the tasks' titles, a word overlap, at most three tasks; nothing is kept and
// nothing runs in the background.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type { RepoRef } from "../paths.ts"
import { isTerminal, listTasks, type Task } from "./store.ts"

export type SimilarTask = {
  task: string
  title: string
  stage: string
}

const SHOWN = 3
/** Tasks looked at: the newest ones; an older folder is not what a new request repeats. */
const SCANNED = 40

const STOP = new Set(
  "the and for with that this from into what when then than how why add fix make use new via per not are was will can its has have you your our their about over under".split(
    " ",
  ),
)

/** The words of a text that carry its subject: lower case, three letters or more, no filler. */
export function subjectWords(text: string): Set<string> {
  const found = new Set<string>()
  for (const raw of text.toLowerCase().match(/[a-z0-9]+/g) ?? []) {
    if (STOP.has(raw)) continue
    const word = raw.length > 3 && raw.endsWith("s") ? raw.slice(0, -1) : raw
    if (word.length >= 3 && !STOP.has(word) && !/^\d+$/.test(word)) found.add(word)
  }
  return found
}

/** How many subject words two texts share, and what share of the shorter one that is. */
export function overlap(a: Set<string>, b: Set<string>): { shared: number; share: number } {
  let shared = 0
  for (const word of a) if (b.has(word)) shared++
  const smaller = Math.min(a.size, b.size)
  return { shared, share: smaller === 0 ? 0 : shared / smaller }
}

/**
 * The open tasks of the repository whose title looks like this one's, best match first. Titles
 * only: a request repeats the words every request is written with, which made unrelated tasks match.
 */
export async function similarOpenTasks(
  ctx: Ctx,
  repo: RepoRef,
  created: Task,
): Promise<SimilarTask[]> {
  const mine = subjectWords(created.title)
  if (mine.size === 0) return []
  const candidates = (await listTasks(ctx, repo))
    .filter((t) => t.slug !== created.slug && !isTerminal(t.stage))
    .sort((a, b) => b.created - a.created)
    .slice(0, SCANNED)
  const scored: { task: Task; shared: number }[] = []
  for (const task of candidates) {
    if (await ctx.fs.exists(join(task.runtimeDir, "archived.json"))) continue
    const { shared, share } = overlap(mine, subjectWords(task.title))
    if (shared >= 2 && share >= 0.4) scored.push({ task, shared })
  }
  scored.sort((a, b) => b.shared - a.shared)
  return scored
    .slice(0, SHOWN)
    .map(({ task }) => ({ task: task.slug, title: task.title, stage: task.stage }))
}

/** The sentence a new task's reply adds, with its leading space; empty when nothing looks alike. */
export async function similarNote(ctx: Ctx, repo: RepoRef, task: Task): Promise<string> {
  const similar = await similarOpenTasks(ctx, repo, task)
  if (similar.length === 0) return ""
  const named = similar.map(({ task: slug, stage }) => `\`${slug}\` (${stage})`).join(", ")
  return ` Open here already and much alike: ${named}. Ask whether this belongs to ${similar.length === 1 ? "it" : "one of them"}; archive none unasked.`
}
