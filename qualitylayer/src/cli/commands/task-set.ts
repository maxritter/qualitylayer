// `task set <key>=<value>…`: what one task is and which approvals it asks for.

import { folderDoc } from "../../core/docs/names.ts"
import { gateModeOf, skipsPlanGate, TASK_GATES } from "../../core/flow.ts"
import { type FinalApproval, finalLetGo } from "../../core/gate/final-approval.ts"
import { approvalsOf, isTheirPlan } from "../../core/gate/plan-approval.ts"
import { ownValue } from "../../core/own-value.ts"
import {
  careOfCadence,
  FINAL_APPROVAL,
  loosened,
  mayLoosen,
  typedAs,
} from "../../core/run/asked-to-loosen.ts"
import {
  appendEvent,
  isTerminal,
  patchReadme,
  readmePath,
  type Task,
  taskTitle,
} from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { extractTaskFlag, requireTask, splitAsked, withTask, withWords } from "./shared.ts"
import { namesPlanners, plannersCmd } from "./task-planners.ts"

const TYPE_ALIASES: Record<string, "feature" | "bugfix"> = {
  feature: "feature",
  bug: "bugfix",
  bugfix: "bugfix",
}

const ENUM_SETTERS: Record<string, readonly string[]> = {
  answers: ["app", "terminal"],
  approvals: ["app", "terminal"],
}

/** `gates=none` skips the Plan's approval as `autonomous` does, and the finished change's too. */
const gatesOf = (value: string) => ({
  gate_mode: value === "none" ? "autonomous" : value,
  final_approval: (value === "none" ? "skip" : "ask") satisfies FinalApproval,
})

/** What one `key=value` pair sets, or null when the key or its value is unknown. */
function settingOf(key: string, value: string): Record<string, string | boolean> | null {
  const normalizedType = key === "type" ? ownValue(TYPE_ALIASES, value) : undefined
  if (normalizedType !== undefined) return { type: normalizedType }
  if (key === "gates" && TASK_GATES.includes(value)) return gatesOf(value)
  if (Object.hasOwn(ENUM_SETTERS, key) && ENUM_SETTERS[key]?.includes(value))
    return { [key]: value }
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
        message: `cannot set "${pair}"; use gates=${TASK_GATES.join("|")}, answers=app|terminal, approvals=app|terminal, type=feature|bug|bugfix, ui=true|false, title=<short name> or planners=<agent:model[:effort],…>|none`,
      })
  }
  return ok(patch)
}

/** Why `task set` refuses these pairs for this task, or null when it may set them. */
function setRefusal(task: Pick<Task, "stage" | "type">, pairs: string[]): string | null {
  const only = (allowed: RegExp) => pairs.every((pair) => allowed.test(pair))
  if (isTerminal(task.stage) && !only(/^title=/)) return "the task is over"
  if (task.type === "chat" && !only(/^(answers|approvals|title)=/))
    return "this is a Chat; Convert to task first"
  if (task.type === "review" && !only(/^title=/))
    return "a review has only a title to set: title=<short name>"
  // A task is classified while it is planned; once the Plan is approved, its kind is part of what
  // the user approved.
  if (task.stage !== "chat" && task.stage !== "plan" && !only(/^(answers|approvals|gates)=/))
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
  if (!parsed.ok) return parsed
  const { gate_mode, ...rest } = parsed.data
  // Once the Plan is approved, only the finished change is still to be decided.
  if (gate_mode === undefined || task.stage !== "plan") return ok(rest)
  if (!skipsPlanGate(gateModeOf(gate_mode)) || !(await isTheirPlan(ctx, task))) return parsed
  return rest.final_approval === "skip"
    ? ok(rest)
    : err({
        code: "bad_args",
        message:
          "This plan came from someone else, so the person approves it here: gates stays two-gates.",
      })
}

/** The approvals this patch takes from the person. */
async function givenUp(
  ctx: Ctx,
  task: Task,
  { gate_mode, final_approval }: Record<string, string | boolean>,
): Promise<string[]> {
  const plan =
    gate_mode === undefined
      ? []
      : loosened(careOfCadence(await approvalsOf(ctx, task)), careOfCadence(gateModeOf(gate_mode)))
  const final = final_approval === "skip" && (await finalLetGo(ctx, task)) === null
  return [...new Set([...plan, ...(final ? [FINAL_APPROVAL] : [])])]
}

/** What the new approvals mean from here on. */
function approvalsNote({ gate_mode, final_approval }: Record<string, string | boolean>): string {
  if (final_approval === "skip")
    return "The finished change goes on without the person too: `qualitylayer done` closes the task once nothing stays open. What stays open is theirs to decide, and so are commits, pushes and pull requests."
  return gate_mode !== undefined && skipsPlanGate(gateModeOf(gate_mode))
    ? "Only the Plan goes on without the person: the finished change still waits for their approval."
    : ""
}

function scopeSetTask(
  ctx: Ctx,
  rawPairs: string[],
  usage: string,
): Result<{ ctx: Ctx; pairs: string[]; asked: string | undefined }> {
  const extracted = extractTaskFlag(rawPairs)
  if (extracted.bad) return err({ code: "bad_args", message: "--task needs a task slug" })
  const { asked, rest } = splitAsked(extracted.args)
  // Until version 17: a session started with 16.0 also names a size, which nothing reads any more.
  const pairs = rest.filter((pair) => !pair.startsWith("profile="))
  if (pairs.length === 0) return err({ code: "bad_args", message: usage })
  const scoped =
    extracted.slug !== undefined
      ? { ...withTask(ctx, extracted.slug), invocationTask: extracted.slug }
      : ctx
  return ok({ ctx: scoped, pairs, asked })
}

export async function setTaskCmd(
  ctx: Ctx,
  rawPairs: string[],
  usage: string,
): Promise<Result<unknown>> {
  const extracted = scopeSetTask(ctx, rawPairs, usage)
  if (!extracted.ok) return extracted
  const { ctx: scoped, pairs, asked } = extracted.data
  const task = await requireTask(scoped)
  if (!task.ok) return task
  return pairs.some(namesPlanners)
    ? plannersCmd(scoped, task.data, pairs, asked)
    : setValues(scoped, task.data, pairs, asked)
}

async function setValues(
  scoped: Ctx,
  task: Task,
  pairs: string[],
  asked: string | undefined,
): Promise<Result<unknown>> {
  const allowed = await allowedPatch(scoped, task, pairs)
  if (!allowed.ok) return allowed
  const { final_approval, ...patch } = allowed.data
  // Approvals without a place of their own follow the questions: moving only these leaves them where they are.
  const { answers, approvals } = task
  if (patch.answers !== undefined && patch.approvals === undefined && approvals === undefined)
    patch.approvals = answers
  const agreed = await mayLoosen(scoped, await givenUp(scoped, task, allowed.data), {
    asked,
    command: typedAs(["task", "set", ...pairs]),
    acts: { task: task },
  })
  if (!agreed.ok) return agreed
  if (Object.keys(patch).length > 0) await patchReadme(scoped, task, patch, "task_set")
  // The document's heading is the title the App shows above it.
  if (typeof patch.title === "string") {
    const path = readmePath(task)
    const text = await scoped.fs.readFile(path)
    await scoped.fs.writeFile(path, text.replace(/^# .*$/m, `# ${patch.title}`))
  }
  await appendEvent(scoped, task, {
    event: "task_classified",
    ...allowed.data,
    ...(agreed.data === null ? {} : { asked: agreed.data.message, said_at: agreed.data.at }),
  })
  // The document was rewritten under the agent that read it; its next whole-file Write would fail.
  const rewritten = `${folderDoc("plan")} was rewritten: read it again before you edit or write it.`
  const words = [Object.keys(patch).length > 0 ? rewritten : "", approvalsNote(allowed.data)]
  const reply = {
    task: task.slug,
    ...patch,
    ...(final_approval === "skip" ? { gates: "none" } : {}),
    document: readmePath(task),
    note: words.filter(Boolean).join(" "),
  }
  return withWords(ok(reply), agreed.data)
}
