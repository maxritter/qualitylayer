// plan export --out <folder> · plan amend --by agent|user --note "<what changed and why>" [--for T<n>]...
// Thin parsing over core/gate/amend.ts: an approved Plan is changed in place, and the note records who
// changed it and why.

import { chatWorkflowRefusal } from "../../core/chat/task.ts"
import { amendPlan } from "../../core/gate/amend.ts"
import { agreedByPerson } from "../../core/gate/amend-asked.ts"
import { inspectInboxTask } from "../../core/inbox/inbox.ts"
import { ownValue } from "../../core/own-value.ts"
import { isOneStepType } from "../../core/task/kinds.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { EXPORT_USAGE, exportCmd } from "./plan-export.ts"
import { documentShareCmd, documentShareUsage } from "./share.ts"
import { parseArgs, requireTask } from "./shared.ts"

const USAGE =
  'usage: qualitylayer plan amend --by agent|user --note "<what changed and why>" [--for T<n>]... [--because "<why it is needed, and what it costs>"] [--asked "<the person\'s exact words>"] (--by user is a change the person asked for or agreed to in this chat or in the App, and takes those words as --asked; repeat --for, or give T<n>,T<m>; an agent\'s note is one plain sentence up to 200 characters, excluding generated task IDs and its prefix; keep longer reasoning in the Plan amendment record or linked task records; a finished task you untick is reopened by this command)'

/** Every task named by a --for, repeated or comma separated, in the order given. */
function tasksNamed(args: string[]): string[] {
  const named: string[] = []
  for (let i = 0; i < args.length; i++) {
    if (args[i] !== "--for") continue
    const value = args[i + 1]
    if (value === undefined || value.startsWith("--")) continue
    named.push(
      ...value
        .split(",")
        .map((id) => id.trim())
        .filter((id) => id !== ""),
    )
    i++
  }
  return named
}

async function amendCmd(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  const { flags } = parseArgs(rest, ["by", "note", "for", "because", "asked"])
  const by = flags.by
  const note = flags.note
  if ((by !== "agent" && by !== "user") || typeof note !== "string" || "add-file" in flags) {
    return err({ code: "bad_args", message: USAGE })
  }
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (by === "user") {
    const asked = typeof flags.asked === "string" ? flags.asked : undefined
    const agreed = await agreedByPerson(ctx, task.data, asked)
    if (!agreed.ok) return agreed
  }
  return amendPlan(ctx, task.data, {
    by,
    note,
    taskIds: tasksNamed(rest),
    ...(typeof flags.because === "string" ? { because: flags.because } : {}),
  })
}

const PLAN_SUBS: Record<string, (ctx: Ctx, rest: string[]) => Promise<Result<unknown>>> = {
  // Until version 17: sessions started with 16.0 run it before the approval opens.
  draft: async () => ok({ message: "Nothing to do.", then_do: "qualitylayer gate open plan" }),
  amend: (ctx, rest) => amendCmd(ctx, rest),
  export: (ctx, rest) => exportCmd(ctx, rest),
  share: (ctx, rest) => documentShareCmd(ctx, "plan", rest),
}

export async function planCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const selected = await requireTask(ctx)
  if (selected.ok && isOneStepType(selected.data.type))
    return chatWorkflowRefusal(selected.data.type)
  const [sub, ...rest] = args
  if (sub === undefined) return inspectInboxTask(ctx, selected.ok ? selected.data.slug : undefined)
  const handler = ownValue(PLAN_SUBS, sub)
  return handler
    ? handler(ctx, rest)
    : err({
        code: "bad_args",
        message: `${USAGE}\n${EXPORT_USAGE}\nusage: ${documentShareUsage("plan")}`,
      })
}
