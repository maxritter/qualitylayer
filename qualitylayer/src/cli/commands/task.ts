// comments resolve <id…|all> · comments list · comments take · task start "<request>" ·
// task handback "<reason>" · task abandon · task set type=… ui=… title=… · task override +security …

import { folderDoc } from "../../core/docs/names.ts"
import { taskAbandon, taskHandback } from "../../core/next.ts"
import { resolveBoundRepo } from "../../core/paths.ts"
import { applyOverrides } from "../../core/scaling.ts"
import {
  appendEvent,
  isTerminal,
  listTasks,
  patchReadme,
  readmePath,
  type Task,
  taskTitle,
} from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { putArchived } from "../../server/api.ts"
import { extractTaskFlag, parseArgs, requireTask, withTask } from "./shared.ts"
import { commentsCmd } from "./task-comments.ts"
import { startTaskCmd } from "./task-start.ts"

export { commentsCmd }

const TASK_USAGE =
  'usage: qualitylayer task start "<request>" [--type feature|bug|chat|review] [--title <words>] [--from <ticket link> | --from-plan <file|->] [--plan [--agent <id>]] · task handback "<reason>" --prompt "<prompt>" · task abandon · task set answers=app|terminal approvals=app|terminal type=feature|bugfix ui=true|false profile=small|full title=<short name> [--task <slug>] · task override <+name|-name>… · task archive|restore <task>'

/** `task handback "<reason>" --prompt "<prompt>"`: close the Plan task and keep the plain prompt. */
async function handbackCmd(ctx: Ctx, words: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(words, ["prompt", "title"])
  if (flags.prompt === true || flags.title === true)
    return err({
      code: "bad_args",
      message: 'usage: qualitylayer task handback "<reason>" --prompt "<prompt>"',
    })
  return taskHandback(ctx, positional.join(" ").trim(), {
    ...(typeof flags.prompt === "string" ? { prompt: flags.prompt } : {}),
    ...(typeof flags.title === "string" ? { title: flags.title } : {}),
  })
}

async function lifecycleCmd(ctx: Ctx, action: "archive" | "restore", names: string[]) {
  if (names.length !== 1 || !names[0]?.trim())
    return err({ code: "bad_args", message: `usage: qualitylayer task ${action} <task>` })
  const repo = await resolveBoundRepo(ctx)
  if (!repo.ok) return repo
  const task = (await listTasks(ctx, repo.data)).find(
    (task) => task.slug === names[0] || `${task.repoId}~${task.slug}` === names[0],
  )
  if (!task)
    return err({ code: "no_task", message: `No task named ${names[0]} in this repository.` })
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
    then: archived
      ? `qualitylayer task restore ${task.slug}`
      : `qualitylayer status --json --task ${task.slug}`,
  })
}

/** `task override +security -second-opinion`: the user's words, recorded as switches of the scaling rules. */
async function overrideCmd(ctx: Ctx, words: string[]): Promise<Result<unknown>> {
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (isTerminal(task.data.stage)) {
    return err({ code: "bad_args", message: `${task.data.slug} is ${task.data.stage}` })
  }
  const applied = applyOverrides(task.data.overrides, words)
  if (!applied.ok) return applied
  await patchReadme(ctx, task.data, { overrides: applied.data })
  await appendEvent(ctx, task.data, { event: "task_overridden", overrides: applied.data })
  return ok({ task: task.data.slug, overrides: applied.data })
}

const ENUM_SETTERS: Record<string, readonly string[]> = {
  type: ["feature", "bugfix"],
  profile: ["small", "full"],
  answers: ["app", "terminal"],
  approvals: ["app", "terminal"],
}

function parseSetPairs(pairs: string[]): Result<Record<string, string | boolean>> {
  const patch: Record<string, string | boolean> = {}
  for (const pair of pairs) {
    const split = pair.indexOf("=")
    const key = split === -1 ? pair : pair.slice(0, split)
    const value = split === -1 ? "" : pair.slice(split + 1)
    if (ENUM_SETTERS[key]?.includes(value)) patch[key] = value
    else if (key === "ui" && (value === "true" || value === "false")) patch.ui = value === "true"
    else if (key === "title" && value.trim() !== "") patch.title = taskTitle("", value)
    else
      return err({
        code: "bad_args",
        message: `cannot set "${pair}"; use answers=app|terminal, approvals=app|terminal, type=feature|bugfix, ui=true|false, profile=small|full or title=<short name>`,
      })
  }
  return ok(patch)
}

/** Why `task set` refuses these pairs for this task, or null when it may set them. */
function setRefusal(task: Pick<Task, "stage" | "type">, pairs: string[]): string | null {
  const only = (allowed: RegExp) => pairs.every((pair) => allowed.test(pair))
  if (task.type === "chat" && !only(/^(answers|approvals|title)=/))
    return "this is a Chat; Convert to task first"
  if (task.type === "review" && !only(/^title=/))
    return "a review has only a title to set: title=<short name>"
  // A task is classified while it is planned; once the Plan is approved, its kind is part of what
  // the user approved.
  if (task.stage !== "chat" && task.stage !== "plan" && !only(/^(answers|approvals)=/))
    return "the task's type, ui flag, profile and title are set in the Plan, before it is approved"
  return null
}

function scopeSetTask(ctx: Ctx, rawPairs: string[]): Result<{ ctx: Ctx; pairs: string[] }> {
  const extracted = extractTaskFlag(rawPairs)
  if (extracted.bad) return err({ code: "bad_args", message: "--task needs a task slug" })
  if (extracted.args.length === 0) return err({ code: "bad_args", message: TASK_USAGE })
  const scoped =
    extracted.slug !== undefined
      ? { ...withTask(ctx, extracted.slug), invocationTask: extracted.slug }
      : ctx
  return ok({ ctx: scoped, pairs: extracted.args })
}

async function setTaskCmd(ctx: Ctx, rawPairs: string[]): Promise<Result<unknown>> {
  const extracted = scopeSetTask(ctx, rawPairs)
  if (!extracted.ok) return extracted
  const { ctx: scoped, pairs } = extracted.data
  const task = await requireTask(scoped)
  if (!task.ok) return task
  const refused = setRefusal(task.data, pairs)
  if (refused !== null) return err({ code: "bad_args", message: refused })
  const parsed = parseSetPairs(pairs)
  if (!parsed.ok) return parsed
  const patch = parsed.data
  await patchReadme(scoped, task.data, patch, "task_set")
  // The document's heading is the title the App shows above it.
  if (typeof patch.title === "string") {
    const path = readmePath(task.data)
    const text = await scoped.fs.readFile(path)
    await scoped.fs.writeFile(path, text.replace(/^# .*$/m, `# ${patch.title}`))
  }
  await appendEvent(scoped, task.data, { event: "task_classified", ...patch })
  // The document was rewritten under the agent that read it; its next whole-file Write would fail.
  return ok({
    task: task.data.slug,
    ...patch,
    document: readmePath(task.data),
    note: `${folderDoc("plan")} was rewritten: read it again before you edit or write it.`,
  })
}

const TASK_SUBS: Record<string, (ctx: Ctx, pairs: string[]) => Promise<Result<unknown>>> = {
  start: (ctx, pairs) => startTaskCmd(ctx, pairs),
  handback: handbackCmd,
  abandon: async (ctx, pairs) =>
    pairs.length > 0
      ? err({ code: "bad_args", message: "usage: qualitylayer task abandon" })
      : taskAbandon(ctx),
  archive: (ctx, pairs) => lifecycleCmd(ctx, "archive", pairs),
  restore: (ctx, pairs) => lifecycleCmd(ctx, "restore", pairs),
  override: overrideCmd,
}

export async function taskCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...pairs] = args
  const handler = sub === undefined ? undefined : TASK_SUBS[sub]
  if (handler) return handler(ctx, pairs)
  if (sub === "set" && pairs.length > 0) return setTaskCmd(ctx, pairs)
  return err({ code: "bad_args", message: TASK_USAGE })
}
