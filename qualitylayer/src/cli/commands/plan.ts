// plan export --out <folder> · plan amend --by agent|user --note "<what changed and why>"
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
  'usage: qualitylayer plan amend --by agent|user --note "<what changed and why>" [--asked "<the person\'s exact words>"] (--by user is a change the person asked for or agreed to, in this chat or in the App, and takes those words as --asked)'

async function amendCmd(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  // Until version 17: `--for` and `--because` of a session started with 16.0 are read and not used.
  const { flags } = parseArgs(rest, ["by", "note", "for", "because", "asked"])
  const by = flags.by
  const note = flags.note
  if ((by !== "agent" && by !== "user") || typeof note !== "string" || "add-file" in flags) {
    return err({ code: "bad_args", message: USAGE })
  }
  const task = await requireTask(ctx)
  if (!task.ok) return task
  if (by === "agent") return amendPlan(ctx, task.data, { by, note })
  const asked = typeof flags.asked === "string" ? flags.asked : undefined
  const agreed = await agreedByPerson(ctx, task.data, asked)
  if (!agreed.ok) return agreed
  const shown = agreed.data === "with-approval" ? { asked } : {}
  return amendPlan(ctx, task.data, { by, note, ...shown })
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
