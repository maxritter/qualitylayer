// A new task's first Plan reply names the open tasks of the project that look like the same work,
// so the agent can reuse one, archive it or deliberately diverge before two builds write the same
// files. Cheap on purpose: the tasks' titles, a word overlap, at most three tasks, one cards file
// read for each; nothing is kept and nothing runs in the background.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { allTasks } from "../docs/outline.ts"
import { readCards } from "../docs/outline-files.ts"
import type { RepoRef } from "../paths.ts"
import { STAGE_ORDER } from "./stages.ts"
import { isTerminal, listTasks, type Task } from "./store.ts"

export type SimilarTask = {
  task: string
  title: string
  stage: string
  /** The Files its task cards plan to change, when it has them. */
  files: string[]
}

const SHOWN = 3
const FILES_SHOWN = 5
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

async function plannedFiles(ctx: Ctx, task: Task): Promise<string[]> {
  if (STAGE_ORDER.indexOf(task.stage) < STAGE_ORDER.indexOf("implement")) return []
  const files = allTasks(await readCards(ctx, task.dir)).flatMap((t) => t.files)
  return [...new Set(files)].slice(0, FILES_SHOWN)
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
  return Promise.all(
    scored.slice(0, SHOWN).map(async ({ task }) => ({
      task: task.slug,
      title: task.title,
      stage: task.stage,
      files: await plannedFiles(ctx, task),
    })),
  )
}

/**
 * What a started task's reply adds: the sentence (with its leading space) and the `similar_open_tasks`
 * field. Both are empty when the task is only continued or nothing looks alike.
 */
export async function similarNote(
  ctx: Ctx,
  repo: RepoRef,
  task: Task,
  created: boolean,
): Promise<{ line: string; fields: { similar_open_tasks?: SimilarTask[] } }> {
  const similar = created ? await similarOpenTasks(ctx, repo, task) : []
  const line = similarLine(similar)
  return {
    line: line === "" ? "" : ` ${line}`,
    fields: similar.length > 0 ? { similar_open_tasks: similar } : {},
  }
}

/** One sentence for the first Plan reply, empty without a similar task. */
export function similarLine(similar: SimilarTask[]): string {
  if (similar.length === 0) return ""
  const parts = similar.map(
    (s) =>
      `\`${s.task}\` (${s.stage}${s.files.length > 0 ? `; plans ${s.files.map((f) => `\`${f}\``).join(", ")}` : ""})`,
  )
  return `This project already has ${similar.length === 1 ? "an open task" : "open tasks"} that ${similar.length === 1 ? "looks" : "look"} like the same work: ${parts.join("; ")}. Ask the user whether to reuse ${similar.length === 1 ? "it" : "one"} or start a separate task (never archive an existing task unless the user explicitly asks).`
}
