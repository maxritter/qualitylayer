// What a decision is about, and the names a person may give it.

import type { Ctx } from "../../ctx.ts"
import { resolveRepo } from "../paths.ts"
import { isArchived } from "../task/archive.ts"
import { isTerminal, listTasks, type Task } from "../task/store.ts"

/** What a decision is about, so that words about something else do not count for it. */
export type Subject = {
  /** The task it belongs to, as `<repo>~<slug>`: a session that works on it need not name it. */
  task: string | null
  /** What the person may call it, the plainest first: its title, its short name, its id. */
  names: readonly string[]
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
