// A hand-back retains the original request and ready prompt on its real task.
// Older runtime-only records remain readable in the App's history.

import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { byCode } from "../code-order.ts"
import { folderDoc } from "../docs/names.ts"
import { plansDir, projectRuntimeDir, type RepoRef, taskDir, taskRuntimeDir } from "../paths.ts"
import { slugify, type Task, taskTitle } from "./store.ts"

export type Handback = {
  slug: string
  title: string
  /** What the user asked, as they said it. */
  words: string
  reason: string
  /** The prompt the plain agent runs; empty when the agent wrote none. */
  prompt: string
  agent: string
  at: number
  root: string
  repoId: string
}

const recordPath = (task: Pick<Task, "runtimeDir">) => join(task.runtimeDir, "handback.json")

export async function readHandback(
  ctx: Ctx,
  task: Pick<Task, "runtimeDir">,
): Promise<Handback | null> {
  const path = recordPath(task)
  if (!(await ctx.fs.exists(path))) return null
  try {
    const parsed = JSON.parse(await ctx.fs.readFile(path)) as Handback
    return typeof parsed.slug === "string" ? parsed : null
  } catch {
    return null
  }
}

/** Keep a hand-back as a record the App lists; returns it with the name it was given. */
export async function saveHandback(
  ctx: Ctx,
  repo: RepoRef,
  input: {
    title?: string | undefined
    words: string
    reason: string
    prompt: string
    agent: string
    task?: Task
  },
): Promise<Handback> {
  const title = input.task?.title ?? taskTitle(input.words, input.title)
  const base = slugify(title)
  let slug = input.task?.slug ?? base
  for (let n = 2; input.task === undefined; n++) {
    const taken =
      (await ctx.fs.exists(taskDir(repo.root, slug))) ||
      (await ctx.fs.exists(taskRuntimeDir(ctx, repo.id, slug)))
    if (!taken) break
    slug = `${base}-${n}`
  }
  const record: Handback = {
    slug,
    title,
    words: input.words.trim(),
    reason: input.reason.trim(),
    prompt: input.prompt.trim(),
    agent: input.agent,
    at: ctx.clock.now(),
    root: repo.root,
    repoId: repo.id,
  }
  const dir = input.task?.runtimeDir ?? taskRuntimeDir(ctx, repo.id, slug)
  await ctx.fs.mkdir(dir)
  await ctx.fs.atomicWrite(recordPath({ runtimeDir: dir }), `${JSON.stringify(record, null, 2)}\n`)
  return record
}

/** A real task stands in the folder. */
async function hasPlanFile(ctx: Ctx, folder: string): Promise<boolean> {
  return ctx.fs.exists(join(folder, folderDoc("plan")))
}

/** The hand-backs of a project that no real task took the name of since. */
export async function listHandbacks(ctx: Ctx, repoId: string): Promise<Handback[]> {
  const tasks = join(projectRuntimeDir(ctx, repoId), "tasks")
  if (!(await ctx.fs.exists(tasks))) return []
  const found: Handback[] = []
  for (const slug of (await ctx.fs.readdir(tasks)).sort(byCode)) {
    const record = await readHandback(ctx, { runtimeDir: join(tasks, slug) })
    if (record === null) continue
    const folder = join(plansDir(record.root), record.slug)
    if (await hasPlanFile(ctx, folder)) continue
    found.push(record)
  }
  return found
}

/** A hand-back as the task the lists show: at the Plan, with no documents. */
export function handbackTask(ctx: Ctx, record: Handback): Task {
  return {
    answers: "app",
    slug: record.slug,
    title: record.title,
    type: "feature",
    ui: false,
    overrides: [],
    stage: "plan",
    iterations: 0,
    created: record.at,
    repoRoot: record.root,
    repoId: record.repoId,
    dir: taskDir(record.root, record.slug),
    runtimeDir: taskRuntimeDir(ctx, record.repoId, record.slug),
  }
}
