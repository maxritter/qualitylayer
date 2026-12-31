// comments resolve <id…|all> · comments list · comments take · task start "<request>" ·
// task handback "<reason>" · task abandon · task set type=… ui=… title=… · task override +security … ·
// task archive | restore | delete | rename | jira-sync

import { taskAbandon, taskHandback } from "../../core/next.ts"
import { ownValue } from "../../core/own-value.ts"
import { mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import { applyOverrides } from "../../core/scaling.ts"
import { saveOverrides } from "../../core/task/overrides.ts"
import { isTerminal } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { oldCommand } from "./old-commands.ts"
import { parseArgs, requireTask, splitAsked, withWords } from "./shared.ts"
import { commentsCmd } from "./task-comments.ts"
import { lifecycleCmd } from "./task-lifecycle.ts"
import {
  DELETE_USAGE,
  deleteCmd,
  JIRA_USAGE,
  jiraSyncCmd,
  RENAME_USAGE,
  renameCmd,
} from "./task-manage.ts"
import { setTaskCmd } from "./task-set.ts"
import { startTaskCmd } from "./task-start.ts"
import { START_USAGE } from "./task-start-args.ts"
import { takeoverCmd } from "./task-takeover.ts"
import { WAKE_USAGE, wakeCmd } from "./task-wake.ts"

export { commentsCmd }

const TASK_USAGE = `${START_USAGE} · task handback "<reason>" --prompt "<prompt>" · task abandon · task set gates=two-gates|verify-only|none answers=app|terminal approvals=app|terminal type=feature|bug|bugfix ui=true|false planners=<agent:model[:effort],…>|none title=<short name> [--task <slug>] · task override <+name|-name>… [--asked "<their words>"] · task archive <task> [--asked "<their words>"] · task restore <task> · ${DELETE_USAGE} · ${RENAME_USAGE} · ${JIRA_USAGE} · ${WAKE_USAGE} · task takeover [<task>] [--force] · every task there is: inbox list`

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

/** `task override +security -second-opinion`: the user's words, recorded as switches of the scaling rules. */
async function overrideCmd(ctx: Ctx, words: string[]): Promise<Result<unknown>> {
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (isTerminal(task.data.stage)) {
    return err({ code: "bad_args", message: `${task.data.slug} is ${task.data.stage}` })
  }
  const { asked, rest } = splitAsked(words)
  const applied = applyOverrides(task.data.overrides, rest)
  if (!applied.ok) return applied
  const less = rest.some((word) => word.startsWith("-")) ? ["a review"] : []
  const agreed = await mayLoosen(ctx, less, {
    asked,
    command: typedAs(["task", "override", ...rest]),
    acts: { task: task.data },
  })
  if (!agreed.ok) return agreed
  await saveOverrides(ctx, task.data, applied.data, agreed.data?.message)
  return withWords(ok({ task: task.data.slug, overrides: applied.data }), agreed.data)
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
  delete: deleteCmd,
  rename: renameCmd,
  "jira-sync": jiraSyncCmd,
  wake: wakeCmd,
  takeover: takeoverCmd,
  // Until version 17: sessions started with 16.0 still report a snag with it.
  friction: oldCommand("friction"),
  override: overrideCmd,
}

export async function taskCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...pairs] = args
  const handler = ownValue(TASK_SUBS, sub)
  if (handler) return handler(ctx, pairs)
  if (sub === "set" && pairs.length > 0) return setTaskCmd(ctx, pairs, TASK_USAGE)
  return err({ code: "bad_args", message: TASK_USAGE })
}
