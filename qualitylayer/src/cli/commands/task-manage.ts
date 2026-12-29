// `task delete | rename | jira-sync`: what the App does with one task beside its workflow.

import { syncTaskToJira } from "../../core/integrations/jira-sync.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { renameTask } from "../../core/task/rename.ts"
import { readmeFrontmatter, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { removeTask } from "../../server/api.ts"
import { strictArgs, withTask } from "./shared.ts"
import { decidedTask, resolveLifecycleTask } from "./task-lifecycle.ts"

export const DELETE_USAGE = 'task delete <task> --confirm <task> [--asked "<their exact words>"]'
export const RENAME_USAGE = 'task rename <task> "<title>"'
export const JIRA_USAGE = 'task jira-sync [<task>] [--url <issue link>] [--asked "<their words>"]'

/** `task delete`: an archived task goes for good, its documents and state with it. */
export async function deleteCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, `qualitylayer ${DELETE_USAGE}`, { values: ["confirm", "asked"] })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const name = words[0]?.trim()
  if (!name || values.confirm !== name)
    return err({
      code: "bad_args",
      message: `usage: qualitylayer ${DELETE_USAGE} (--confirm repeats the task's name: deleting cannot be undone)`,
    })
  const found = await resolveLifecycleTask(ctx, name)
  if (!found.ok) return found
  const allowed = await personAsked(ctx, {
    quote: values.asked,
    what: "deletes a task",
    about: aboutTask(ctx, found.data),
  })
  return allowed.ok ? deleteTask(ctx, found.data) : allowed
}

async function deleteTask(ctx: Ctx, { slug, repoId }: Task): Promise<Result<unknown>> {
  const removed = await removeTask(ctx, `${repoId}~${slug}`)
  if (!removed.ok) return removed
  return ok({
    task: slug,
    deleted: true,
    plan: removed.data.plan,
    message: "Task deleted for good. Its branch and commits stay in the repository.",
  })
}

/** `task rename`: a new title at any step; the task's name in commands, its folder and branch stay. */
export async function renameCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, `qualitylayer ${RENAME_USAGE}`, { max: 2 })
  if (!parsed.ok) return parsed
  const [name, title] = parsed.data.words
  if (!name || !title?.trim())
    return err({ code: "bad_args", message: `usage: qualitylayer ${RENAME_USAGE}` })
  const found = await resolveLifecycleTask(ctx, name)
  if (!found.ok) return found
  const renamed = await renameTask(ctx, found.data, title)
  return renamed.ok ? ok({ task: found.data.slug, ...renamed.data }) : renamed
}

/** `task jira-sync`: the task's summary for its Jira issue, posted by the person's own CLI when that is set up. */
export async function jiraSyncCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, `qualitylayer ${JIRA_USAGE}`, { values: ["url", "asked"] })
  if (!parsed.ok) return parsed
  const { words, values } = parsed.data
  const scoped = words[0] ? withTask(ctx, words[0]) : ctx
  const task = await decidedTask(scoped, values.asked, "decides what goes to Jira")
  if (!task.ok) return task
  const from = (await readmeFrontmatter(ctx, task.data)).from
  const synced = await syncTaskToJira(ctx, task.data, values.url ?? from)
  if (!synced.ok) return synced
  const { mode, markdown, ticket } = synced.data
  return ok({
    task: task.data.slug,
    issue: ticket.key,
    url: ticket.url,
    posted: mode === "direct-cli",
    markdown,
    message:
      mode === "direct-cli"
        ? `Posted the summary to ${ticket.key}.`
        : `Nothing was posted: add this summary to ${ticket.key} as a comment with your own Jira tools.`,
  })
}
