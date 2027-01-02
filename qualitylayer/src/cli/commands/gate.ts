// gate open plan | final · gate decide changes "<remark>" · gate wait (outside the App: blocks until
// the person decides, comments or the reviewers finish)
// (a person's own terminal, outside any agent, also has gate decide approve; the agent has it with
// --asked "<the person's words>" when a message of theirs since the gate opened holds them).
// Thin parsing over core/gate; the chat's `decide` and the Cockpit's button
// end in the same record().

import { chatWorkflowRefusal } from "../../core/chat/task.ts"
import { ledPart } from "../../core/handoff/part-lead.ts"
import { isOneStepType } from "../../core/task/kinds.ts"
import type { Task } from "../../core/task/store.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { approves, decideGateCmd } from "./gate-decide.ts"
import { approvePart } from "./gate-decide-part.ts"
import { openGateCmd } from "./gate-open.ts"
import { closedWait, waitGateCmd } from "./gate-wait.ts"
import { requireOwnTask, requireTask } from "./shared.ts"

/** The wait on the open task; once the approval closed it, the closing step answers instead. */
async function waitOnTask(ctx: Ctx, task: Result<Task>, rest: string[]): Promise<Result<unknown>> {
  if (task.ok) return waitGateCmd(ctx, task.data, rest)
  return closedBy(ctx, task)
}

/** The final approval, a click that recorded itself among them, left no open task: that is the answer. */
async function closedBy(ctx: Ctx, task: Result<Task>): Promise<Result<unknown>> {
  const closed = !task.ok && task.error.code === "no_task" ? await closedWait(ctx) : null
  return closed === null ? task : ok({ already: true, ...closed })
}

/** A decision on the session's own task, or an approval of a part of the large change it looks after. */
async function decide(ctx: Ctx, rest: string[]): Promise<Result<unknown>> {
  const part = approves(rest) ? await ledPart(ctx) : null
  if (part !== null) return approvePart(ctx, part, rest)
  const task = await requireOwnTask(ctx)
  if (!task.ok) return closedBy(ctx, task)
  const { type } = task.data
  return isOneStepType(type) ? chatWorkflowRefusal(type) : decideGateCmd(ctx, task.data, rest)
}

export async function gateCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const [sub, ...rest] = args
  if (sub === "decide") return decide(ctx, rest)
  // An agent that wrote the whole Plan file dropped its front matter: opening puts it back.
  const task = await requireTask(ctx, sub === "open")
  if (task.ok && isOneStepType(task.data.type)) return chatWorkflowRefusal(task.data.type)
  if (sub === "open") return openGateCmd(ctx, task, rest)
  if (sub === "wait") return waitOnTask(ctx, task, rest)
  return err({
    code: "bad_args",
    message:
      'usage: qualitylayer gate open plan | final · gate wait [--wait-seconds <n>] · gate decide changes "<remark>" (check status with qualitylayer next)',
  })
}
