// Task lifecycle commands (`task archive|restore`) with human-authority guard inside agent sessions.

import { resolveBoundRepo } from "../../core/paths.ts"
import { aboutTask } from "../../core/run/asked-about.ts"
import { personAsked } from "../../core/run/person-asked.ts"
import { listTasks, type Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { putArchived } from "../../server/api.ts"
import { parseArgs, requireOwnTask } from "./shared.ts"

/** The current or named task, once the person's words for `what` are proven to be about it. */
export async function decidedTask(
  ctx: Ctx,
  quote: string | undefined,
  what: string,
): Promise<Result<Task>> {
  const task = await requireOwnTask(ctx)
  if (!task.ok) return task
  const allowed = await personAsked(ctx, { quote, what, about: aboutTask(ctx, task.data) })
  return allowed.ok ? task : allowed
}

export async function resolveLifecycleTask(ctx: Ctx, name: string): Promise<Result<Task>> {
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const task = (await listTasks(ctx, repo.data)).find(
    (entry) => entry.slug === name || `${entry.repoId}~${entry.slug}` === name,
  )
  return task
    ? ok(task)
    : err({
        code: "no_task",
        message: `No task named ${name} in this repository. \`qualitylayer tasks\` lists them.`,
      })
}

export async function lifecycleCmd(
  ctx: Ctx,
  action: "archive" | "restore",
  rawArgs: string[],
): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(rawArgs, action === "archive" ? ["asked"] : [])
  const rawName =
    positional.length === 1
      ? positional[0]
      : positional.length === 0
        ? (ctx.invocationTask ?? ctx.env.get("QUALITYLAYER_TASK"))
        : ""
  const name = rawName?.trim() ?? ""
  if (!name || flags.asked === true) {
    return err({
      code: "bad_args",
      message:
        action === "archive"
          ? 'usage: qualitylayer task archive <task> [--asked "<their exact words>"]'
          : "usage: qualitylayer task restore <task>",
    })
  }
  const found = await resolveLifecycleTask(ctx, name)
  if (!found.ok) return found
  const task = found.data
  if (action === "archive") {
    const allowed = await personAsked(ctx, {
      quote: typeof flags.asked === "string" ? flags.asked : undefined,
      what: "archives a task",
      about: aboutTask(ctx, task),
      judged: true,
      undoable: true,
    })
    if (!allowed.ok) return allowed
  }
  const archived = action === "archive"
  const result = await putArchived(ctx, `${task.repoId}~${task.slug}`, { archived })
  if (!result.ok) return result
  return ok({
    task: task.slug,
    stage: task.stage,
    archived,
    message: archived
      ? "Task archived. Its stage, documents, approvals and evidence are kept. Restore it before continuing."
      : "Task restored. No agent was started.",
    then_do: archived
      ? `qualitylayer task restore ${task.slug}`
      : `qualitylayer status --json --task ${task.slug}`,
  })
}
