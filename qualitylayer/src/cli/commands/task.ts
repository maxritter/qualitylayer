// comments resolve <id…|all> · comments list · comments take · task start "<request>" ·
// task handback "<reason>" · task abandon · task set type=… ui=… title=… · task override +security … ·
// task archive | restore | delete | rename | jira-sync

import { folderDoc } from "../../core/docs/names.ts"
import { gateModeOf, skipsPlanGate } from "../../core/flow.ts"
import { approvalsOf, isTheirPlan } from "../../core/gate/plan-approval.ts"
import { taskAbandon, taskHandback } from "../../core/next.ts"
import { ownValue } from "../../core/own-value.ts"
import { careOfCadence, loosened, mayLoosen, typedAs } from "../../core/run/asked-to-loosen.ts"
import { applyOverrides } from "../../core/scaling.ts"
import { saveOverrides } from "../../core/task/overrides.ts"
import {
  appendEvent,
  isTerminal,
  patchReadme,
  readmePath,
  type Task,
  taskTitle,
} from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { oldCommand } from "./old-commands.ts"
import {
  extractTaskFlag,
  parseArgs,
  requireTask,
  splitAsked,
  withTask,
  withWords,
} from "./shared.ts"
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
import { startTaskCmd } from "./task-start.ts"
import { START_USAGE } from "./task-start-args.ts"
import { takeoverCmd } from "./task-takeover.ts"
import { WAKE_USAGE, wakeCmd } from "./task-wake.ts"

export { commentsCmd }

const TASK_USAGE = `${START_USAGE} · task handback "<reason>" --prompt "<prompt>" · task abandon · task set gates=two-gates|verify-only|autonomous answers=app|terminal approvals=app|terminal type=feature|bug|bugfix ui=true|false title=<short name> [--task <slug>] · task override <+name|-name>… [--asked "<their words>"] · task archive <task> [--asked "<their words>"] · task restore <task> · ${DELETE_USAGE} · ${RENAME_USAGE} · ${JIRA_USAGE} · ${WAKE_USAGE} · task takeover [<task>] [--force]`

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

const TYPE_ALIASES: Record<string, "feature" | "bugfix"> = {
  feature: "feature",
  bug: "bugfix",
  bugfix: "bugfix",
}

const ENUM_SETTERS: Record<string, readonly string[]> = {
  gates: ["two-gates", "verify-only", "autonomous"],
  answers: ["app", "terminal"],
  approvals: ["app", "terminal"],
}

/** What one `key=value` pair sets, or null when the key or its value is unknown. */
function settingOf(key: string, value: string): Record<string, string | boolean> | null {
  const normalizedType = key === "type" ? ownValue(TYPE_ALIASES, value) : undefined
  if (normalizedType !== undefined) return { type: normalizedType }
  if (Object.hasOwn(ENUM_SETTERS, key) && ENUM_SETTERS[key]?.includes(value))
    return { [key === "gates" ? "gate_mode" : key]: value }
  if (key === "ui" && (value === "true" || value === "false")) return { ui: value === "true" }
  return key === "title" && value.trim() !== "" ? { title: taskTitle("", value) } : null
}

function parseSetPairs(pairs: string[]): Result<Record<string, string | boolean>> {
  const patch: Record<string, string | boolean> = {}
  for (const pair of pairs) {
    const split = pair.indexOf("=")
    const setting =
      split === -1 ? settingOf(pair, "") : settingOf(pair.slice(0, split), pair.slice(split + 1))
    if (setting !== null) Object.assign(patch, setting)
    else
      return err({
        code: "bad_args",
        message: `cannot set "${pair}"; use gates=two-gates|verify-only|autonomous, answers=app|terminal, approvals=app|terminal, type=feature|bug|bugfix, ui=true|false or title=<short name>`,
      })
  }
  return ok(patch)
}

/** Why `task set` refuses these pairs for this task, or null when it may set them. */
function setRefusal(task: Pick<Task, "stage" | "type">, pairs: string[]): string | null {
  const only = (allowed: RegExp) => pairs.every((pair) => allowed.test(pair))
  if (task.stage !== "plan" && pairs.some((p) => p.startsWith("gates=")))
    return "Change gates only during Plan, before approval."
  if (task.type === "chat" && !only(/^(answers|approvals|title)=/))
    return "this is a Chat; Convert to task first"
  if (task.type === "review" && !only(/^title=/))
    return "a review has only a title to set: title=<short name>"
  // A task is classified while it is planned; once the Plan is approved, its kind is part of what
  // the user approved.
  if (task.stage !== "chat" && task.stage !== "plan" && !only(/^(answers|approvals)=/))
    return "the task's type, ui flag and title are set in the Plan, before it is approved"
  return null
}

/** What these pairs set on this task, or why they may not. */
async function allowedPatch(
  ctx: Ctx,
  task: Task,
  pairs: string[],
): Promise<ReturnType<typeof parseSetPairs>> {
  const refused = setRefusal(task, pairs)
  if (refused !== null) return err({ code: "bad_args", message: refused })
  const parsed = parseSetPairs(pairs)
  if (!parsed.ok || !skipsPlanGate(gateModeOf(parsed.data.gate_mode))) return parsed
  return (await isTheirPlan(ctx, task))
    ? err({
        code: "bad_args",
        message:
          "This plan came from someone else, so the person approves it here: gates stays two-gates.",
      })
    : parsed
}

function scopeSetTask(
  ctx: Ctx,
  rawPairs: string[],
): Result<{ ctx: Ctx; pairs: string[]; asked: string | undefined }> {
  const extracted = extractTaskFlag(rawPairs)
  if (extracted.bad) return err({ code: "bad_args", message: "--task needs a task slug" })
  const { asked, rest } = splitAsked(extracted.args)
  // Until version 17: a session started with 16.0 also names a size, which nothing reads any more.
  const pairs = rest.filter((pair) => !pair.startsWith("profile="))
  if (pairs.length === 0) return err({ code: "bad_args", message: TASK_USAGE })
  const scoped =
    extracted.slug !== undefined
      ? { ...withTask(ctx, extracted.slug), invocationTask: extracted.slug }
      : ctx
  return ok({ ctx: scoped, pairs, asked })
}

async function setTaskCmd(ctx: Ctx, rawPairs: string[]): Promise<Result<unknown>> {
  const extracted = scopeSetTask(ctx, rawPairs)
  if (!extracted.ok) return extracted
  const { ctx: scoped, pairs, asked } = extracted.data
  const task = await requireTask(scoped)
  if (!task.ok) return task
  const allowed = await allowedPatch(scoped, task.data, pairs)
  if (!allowed.ok) return allowed
  const patch = allowed.data
  const less =
    patch.gate_mode === undefined
      ? []
      : loosened(
          careOfCadence(await approvalsOf(scoped, task.data)),
          careOfCadence(gateModeOf(patch.gate_mode)),
        )
  const agreed = await mayLoosen(scoped, less, {
    asked,
    command: typedAs(["task", "set", ...pairs]),
    acts: { task: task.data },
  })
  if (!agreed.ok) return agreed
  await patchReadme(scoped, task.data, patch, "task_set")
  // The document's heading is the title the App shows above it.
  if (typeof patch.title === "string") {
    const path = readmePath(task.data)
    const text = await scoped.fs.readFile(path)
    await scoped.fs.writeFile(path, text.replace(/^# .*$/m, `# ${patch.title}`))
  }
  await appendEvent(scoped, task.data, {
    event: "task_classified",
    ...patch,
    ...(agreed.data === null ? {} : { asked: agreed.data.message }),
  })
  // The document was rewritten under the agent that read it; its next whole-file Write would fail.
  const rewritten = `${folderDoc("plan")} was rewritten: read it again before you edit or write it.`
  const planOnly = patch.gate_mode !== undefined && skipsPlanGate(gateModeOf(patch.gate_mode))
  const reply = {
    task: task.data.slug,
    ...patch,
    document: readmePath(task.data),
    note: planOnly
      ? `${rewritten} Only the Plan goes on without the person: the finished change still waits for their approval.`
      : rewritten,
  }
  return withWords(ok(reply), agreed.data)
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
  if (sub === "set" && pairs.length > 0) return setTaskCmd(ctx, pairs)
  return err({ code: "bad_args", message: TASK_USAGE })
}
