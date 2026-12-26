import { decidePicker } from "../core/conversation/pickers.ts"
import { outsideLead } from "../core/handoff/outside.ts"
import { listRuns } from "../core/run/registry.ts"
import { isArchived } from "../core/task/archive.ts"
import { boundSlug, keyOf } from "../core/task/binding.ts"
import type { Task } from "../core/task/store.ts"
import { type Ctx, err, ok } from "../ctx.ts"
import { locate } from "./api-projects.ts"

async function isPickerAuthorized(
  ctx: Ctx,
  task: Task,
  sessionId: string,
  canAnswer: () => Promise<boolean>,
): Promise<boolean> {
  if (!(await canAnswer()) || (await isArchived(ctx, task))) return false
  const busy = listRuns(ctx.home).some(
    (run) =>
      run.agent === "claude-code" &&
      run.nativeSession === sessionId &&
      !["stopped", "failed"].includes(run.status),
  )
  if (busy) return false
  const latest = await outsideLead(ctx, task)
  return (
    latest?.sessionId === sessionId &&
    latest.agent === "claude-code" &&
    boundSlug(ctx, task.repoId, keyOf(sessionId)) === task.slug
  )
}

export async function postTaskPicker(
  ctx: Ctx,
  id: string,
  body: Record<string, unknown>,
  canAnswer: () => Promise<boolean>,
) {
  if (!(await canAnswer())) return err({ code: "held", message: "This browser may only watch" })
  const found = await locate(ctx, id)
  if (!found.ok) return found
  const { task } = found.data
  const current = await outsideLead(ctx, task)
  const sessionId = current?.sessionId
  if (
    current?.agent !== "claude-code" ||
    !sessionId ||
    sessionId !== body.session ||
    typeof body.callId !== "string"
  ) {
    return err({
      code: "bad_args",
      message: "This is not the task's current Claude Code session",
    })
  }
  if ((await isArchived(ctx, task)) || boundSlug(ctx, task.repoId, keyOf(sessionId)) !== task.slug)
    return err({ code: "held", message: "This session is no longer bound to this active task" })
  const decided = await decidePicker(ctx, sessionId, body.callId, body.answers, () =>
    isPickerAuthorized(ctx, task, sessionId, canAnswer),
  )
  return decided
    ? ok({ status: "submitted" })
    : err({ code: "held", message: "This question is no longer waiting" })
}
