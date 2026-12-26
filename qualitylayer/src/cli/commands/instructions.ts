// instructions · instructions add <step> "<line>" · instructions done|skip <step> <n>: the
// required lines of the person's instructions (core/required-lines.ts). Listing and adding work
// anywhere; done and skip record a line of the current task.

import { FLOW_STEPS, type FlowStepId } from "../../core/flow.ts"
import { readPersonal, saveInstructions } from "../../core/instructions.ts"
import { currentLines, recordLine, requiredView } from "../../core/required-lines.ts"
import { isProjectCheck, withRequiredLine } from "../../core/required-parse.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { parseArgs, requireTask } from "./shared.ts"

const USAGE =
  'usage: qualitylayer instructions · instructions add <step> "<line>" · instructions done <step> <n> --note "<what you did>" · instructions skip <step> <n> --reason "<why>"'

const stepOf = (word: string | undefined): FlowStepId | null => {
  const id = word?.toLowerCase()
  return FLOW_STEPS.some((s) => s.id === id) ? (id as FlowStepId) : null
}

async function add(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(rest)
  const step = stepOf(positional[0])
  const words = positional.slice(1).join(" ").trim()
  if (step === null || words === "" || Object.keys(flags).length > 0)
    return err({ code: "bad_args", message: USAGE })
  const personal = await readPersonal(ctx)
  const saved = await saveInstructions(
    ctx,
    withRequiredLine(personal?.text ?? "", step, words),
    personal?.updated ?? 0,
  )
  if (saved.status !== 200) return err({ code: "bad_args", message: String(saved.body.error) })
  return ok({
    added: { step, line: words, source: "you" },
    then_do: "Your next task requires it; a running task keeps the lines it started with.",
  })
}

/** The current task's lines with what became of each; outside a task, the lines a new task takes. */
async function list(ctx: Ctx): Promise<Result<unknown>> {
  const task = await requireTask(ctx)
  if (task.ok) return ok({ task: task.data.slug, ...(await requiredView(ctx, task.data)) })
  const lines = await currentLines(ctx)
  return ok({
    lines: lines.map((line) => ({ ...line, project_check: isProjectCheck(line) })),
    note: "A new task takes these lines when it starts.",
  })
}

export async function instructionsCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  if (sub === undefined || sub === "list") return list(ctx)
  if (sub === "add") return add(ctx, rest)
  if (sub === "done" || sub === "skip") return record(ctx, sub, rest)
  return err({ code: "bad_args", message: USAGE })
}

/** `done <step> <n> --note` or `skip <step> <n> --reason`: a line of the current task. */
async function record(ctx: Ctx, sub: "done" | "skip", rest: string[]): Promise<Result<unknown>> {
  const { positional, flags } = parseArgs(rest, ["note", "reason"])
  const step = stepOf(positional[0])
  const n = Number(positional[1])
  if (step === null || !Number.isInteger(n) || n < 1)
    return err({ code: "bad_args", message: USAGE })
  const task = await requireTask(ctx)
  if (!task.ok) return task
  const note = flags[sub === "done" ? "note" : "reason"]
  const recorded = await recordLine(ctx, task.data, {
    step,
    n,
    state: sub === "done" ? "done" : "skipped",
    note: typeof note === "string" ? note : positional.slice(2).join(" "),
  })
  if (!recorded.ok) return recorded
  return ok({
    recorded: recorded.data,
    then_do: "Review shows it to the person. Go on with the step.",
  })
}
