// `task wake <task>`: the App's Wake agent. What the person decided and a session never heard (an
// approval, answers, feedback) reaches the task's running session, or resumes the one that stopped.
// It carries QualityLayer's own message, never words of the caller.

import type { RunRecord } from "../../core/run/contracts.ts"
import { sessionCaller } from "../../core/run/session-caller.ts"
import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import { newestTaskRun, userPaused, type WakeOutcome } from "../../server/task-wake.ts"
import { askServer } from "./local-server.ts"
import { requireTask, strictArgs, withTask } from "./shared.ts"

export const WAKE_USAGE = "task wake [<task>]"

const SAID: Record<Exclude<WakeOutcome["status"], "queued-for-external">, string> = {
  delivered: "The task's session has what it was waiting for.",
  "queued-for-turn-end": "The session is busy; it hears it when its turn ends.",
  "no-wake-needed": "Nothing waits for this task's session.",
}

/** Why this session is not woken: it is the one that asks, or the person stopped it. */
function staysAsleep(run: RunRecord | null, caller: string | null | undefined): string | null {
  if (run === null) return null
  if (caller === run.id) return "This is the task's own session. Run `qualitylayer next` to go on."
  return userPaused(run)
    ? `The person stopped this session. Once they want it to go on: qualitylayer sessions ${run.status === "running" ? "send" : "resume"} ${run.id} --asked "<their exact words>"`
    : null
}

const wakeReply = (wake: WakeOutcome) =>
  wake.status === "queued-for-external"
    ? {
        woken: false,
        message: "No session of this task that the App started could be woken.",
        then: wake.copyCommand, // NOSONAR — JSON CLI protocol string field, not a thenable
      }
    : {
        woken: wake.status === "delivered",
        ...("runId" in wake ? { session: wake.runId } : {}),
        message: SAID[wake.status],
      }

export async function wakeCmd(ctx: Ctx, args: string[]): Promise<Result<unknown>> {
  const parsed = strictArgs(args, `qualitylayer ${WAKE_USAGE}`, {})
  if (!parsed.ok) return parsed
  const [name] = parsed.data.words
  const found = await requireTask(name ? withTask(ctx, name) : ctx)
  if (!found.ok) return found
  const task = found.data
  const caller = sessionCaller(ctx)
  if (!caller.ok) return caller
  const refusal = staysAsleep(newestTaskRun(ctx, task), caller.data?.run)
  if (refusal !== null) return err({ code: "bad_args", message: refusal })
  const id = encodeURIComponent(`${task.repoId}~${task.slug}`)
  const woken = await askServer(ctx, `/api/tasks/${id}/wake`, {})
  return woken.ok ? ok({ task: task.slug, ...wakeReply(woken.data.wake as WakeOutcome) }) : woken
}
