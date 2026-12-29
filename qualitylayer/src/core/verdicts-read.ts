// Readers for recorded JSONL judge verdicts (`verdicts/<assignment>.jsonl`).

import { join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { isRunId } from "./review/screen-evidence.ts"
import type { Task } from "./task/store.ts"
import type { VerdictEntry, VerdictWord } from "./verdicts.ts"

export const verdictsDir = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "verdicts")
export const verdictsPath = (task: Pick<Task, "runtimeDir">, assignment: string) =>
  join(verdictsDir(task), `${assignment.replace(/[^A-Za-z0-9-]/g, "")}.jsonl`)

export function parseVerdictLines(content: string): VerdictEntry[] {
  const entries: VerdictEntry[] = []
  for (const line of content.split("\n")) {
    if (line.trim() === "") continue
    try {
      const entry = JSON.parse(line) as VerdictEntry
      if (typeof entry.item === "string" && typeof entry.verdict === "string") entries.push(entry)
    } catch {
      // A torn line from a crashed judge hides itself, nothing else.
    }
  }
  return entries
}

/** Read every recorded verdict entry of an assignment in order, skipping torn lines. */
export async function readAllVerdictEntries(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  assignment: string,
): Promise<VerdictEntry[]> {
  const path = verdictsPath(task, assignment)
  if (!(await ctx.fs.exists(path))) return []
  return parseVerdictLines(await ctx.fs.readFile(path))
}

/** Every item of an assignment with its latest verdict. */
export async function readVerdicts(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
  assignment: string,
): Promise<Map<string, VerdictEntry>> {
  const found = new Map<string, VerdictEntry>()
  for (const entry of await readAllVerdictEntries(ctx, task, assignment)) {
    found.set(entry.item, entry)
  }
  return found
}

async function readVerdictFiles(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<{ name: string; entries: VerdictEntry[] }[]> {
  const dir = verdictsDir(task)
  const names = (await ctx.fs.readdir(dir).catch(() => [] as string[])).filter((name) =>
    name.endsWith(".jsonl"),
  )
  return Promise.all(
    names.map(async (name) => ({
      name,
      entries: parseVerdictLines(await ctx.fs.readFile(join(dir, name))),
    })),
  )
}

/**
 * The latest `acceptance:A<n>` verdict of each step across every assignment: what a judge recorded
 * for the acceptance test when it kept no evidence run of its own.
 */
export async function acceptanceVerdicts(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Map<string, VerdictEntry>> {
  const found = new Map<string, VerdictEntry>()
  for (const { entries } of await readVerdictFiles(ctx, task)) {
    for (const entry of entries) {
      if (!entry.item.startsWith("acceptance:")) continue
      const step = entry.item.slice("acceptance:".length)
      if ((found.get(step)?.at ?? 0) <= entry.at) found.set(step, entry)
    }
  }
  return found
}

/**
 * The latest run the verdicts judged where every judged item passed: the run whose evidence a task
 * keeps besides its last runs. Null when no run passed.
 */
export async function passedRun(ctx: Ctx, task: Pick<Task, "runtimeDir">): Promise<string | null> {
  const runs = new Map<string, { latest: number; words: Map<string, VerdictWord> }>()
  for (const { name, entries } of await readVerdictFiles(ctx, task)) {
    for (const entry of entries) {
      if (!isRunId(entry.run)) continue
      const seen = runs.get(entry.run) ?? { latest: 0, words: new Map<string, VerdictWord>() }
      seen.latest = Math.max(seen.latest, entry.at)
      seen.words.set(`${name}\n${entry.item}`, entry.verdict)
      runs.set(entry.run, seen)
    }
  }
  let found: { run: string; latest: number } | null = null
  for (const [run, { latest, words }] of runs) {
    const all = [...words.values()]
    const cleanPass = all.includes("pass") && !all.some((w) => w === "fail" || w === "missing")
    if (cleanPass && (found === null || latest >= found.latest)) found = { run, latest }
  }
  return found?.run ?? null
}
