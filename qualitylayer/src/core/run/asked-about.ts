// What a decision is about, and the names a person may give it.

import type { Ctx } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { keyOf } from "../task/binding.ts"
import { observedTarget } from "../task/bound-target.ts"
import { isTerminal, listTasks, type Task } from "../task/store.ts"
import { mentions, namesIt } from "./names-in-words.ts"
import { readRun } from "./registry.ts"
import type { CallerSession } from "./session-caller.ts"

/** What a decision is about, so that words about something else do not count for it. */
export type Subject = {
  /** The task it belongs to, as `<repo>~<slug>`: a session that works on it need not name it. */
  task: string | null
  /** What the person may call it, the plainest first: its title, its short name, its id. */
  names: readonly string[]
  /** The command names it for the person, who talks to the session that looks after it (handoff/part-lead.ts). */
  named?: true
  /**
   * The names of the others there are, and whether the words could mean one of them as well: `alike`
   * are the titles of those, where they are kept.
   */
  others: () => Promise<{ names: readonly string[]; several: boolean; alike?: readonly string[] }>
}

const idOf = (task: Pick<Task, "repoId" | "slug">) => `${task.repoId}~${task.slug}`

export const taskNames = (task: Pick<Task, "repoId" | "slug" | "title">): string[] => [
  task.title,
  task.slug,
  // The date in front of a short name is nothing a person says.
  task.slug.replace(/^\d{4}-\d{2}-\d{2}-/, ""),
  idOf(task),
]

/** Whether two tasks stand alike, so that words about one could mean the other. */
async function standsAs(ctx: Ctx, task: Task): Promise<(other: Task) => Promise<boolean>> {
  const archived = await isArchived(ctx, task)
  return async (other) =>
    isTerminal(other.stage) === isTerminal(task.stage) &&
    (await isArchived(ctx, other)) === archived
}

/** A task as what a decision is about; words could mean those of its project that stand as it does. */
export const aboutTask = (ctx: Ctx, task: Task): Subject => ({
  task: idOf(task),
  names: taskNames(task),
  others: async () => {
    const repo = await resolveRepo({ ...ctx, env: { ...ctx.env, cwd: () => task.repoRoot } })
    if (!repo.ok) return { names: [], several: false }
    const others = (await listTasks(ctx, repo.data)).filter(({ slug }) => slug !== task.slug)
    const alikeTo = await standsAs(ctx, task)
    const alike: string[] = []
    for (const other of others) if (await alikeTo(other)) alike.push(other.title)
    return { names: others.flatMap(taskNames), several: alike.length > 0, alike }
  },
})

/** A title of one everyday word ("Approvals") names no task by itself. */
const tellingNames = (task: Task): string[] =>
  taskNames(task).filter((name) => /[\s_-]/.test(name.trim()))

/**
 * The title of a task of this project these words name, where it is not what the decision acts on.
 * `acts`: that task, or what a new one is called; nothing for a setting, which holds for every task.
 */
export async function namesAnother(
  ctx: Ctx,
  words: string,
  acts: { task?: Task; names?: readonly string[] },
): Promise<string | null> {
  const cwd = acts.task?.repoRoot ?? ctx.env.cwd()
  const repo = await resolveRepo({ ...ctx, env: { ...ctx.env, cwd: () => cwd } })
  if (!repo.ok) return null
  const own = [...(acts.names ?? []), ...(acts.task ? taskNames(acts.task) : [])]
  const others = (await listTasks(ctx, repo.data)).filter(({ slug }) => slug !== acts.task?.slug)
  // Words out of a new task's own request are about that one, whatever else they name.
  if (own.some((name) => mentions(name, words))) return null
  if (namesIt(words, own, others.flatMap(tellingNames))) return null
  return others.find((task) => namesIt(words, tellingNames(task), own))?.title ?? null
}

/** The task the calling session works on; null for none, "" when that cannot be told. */
export async function taskOfCaller(
  ctx: Ctx,
  { session, run }: CallerSession,
): Promise<string | null> {
  const record = run === null ? null : readRun(ctx.home, run)
  const own = record?.task ?? (record?.purpose.kind === "task" ? record.purpose.task : undefined)
  if (own !== undefined) return own
  const target = await observedTarget(ctx, keyOf(session))
  if (target.kind === "bound") return `${target.repo.id}~${target.slug}`
  return target.kind === "absent" ? null : ""
}
