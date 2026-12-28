// The result page in Verify's replies: to be drawn once the checks pass, and opened for the person when
// the pass turns to them.

import { workersField } from "../../core/cost/workers.ts"
import type { NextPayload } from "../../core/next.ts"
import { resolveRepo } from "../../core/paths.ts"
import { notedPage, type PageField, pageFields } from "../../core/stop/reply.ts"
import { finalStop } from "../../core/stop/stops.ts"
import { resolveTask } from "../../core/task/store.ts"
import type { DeterministicVerifyReport } from "../../core/verify-deterministic.ts"
import { type Ctx, ok, type Result } from "../../ctx.ts"
import { requireTask } from "./shared.ts"
import { showStop } from "./stop-shown.ts"

/**
 * The reply with the result page to draw, while it is missing or older than the code. The checks have
 * passed, so it tells what is true, and the change is not handed over yet: the one moment that costs no
 * second drawing. Not while the person's request still waits to be taken: that changes the code.
 */
export async function withPageToDraw<T extends DeterministicVerifyReport & { next?: string }>(
  ctx: Ctx,
  reply: T,
): Promise<T & PageField & { agents_and_models?: string }> {
  const repo = await resolveRepo(ctx)
  const task = repo.ok ? await resolveTask(ctx, repo.data).catch(() => null) : null
  if (!reply.ok || task?.stage !== "verify") return reply
  if (task.profile === "small" && reply.next === undefined) return reply
  const page = await notedPage(ctx, task, await finalStop(ctx, task), { agentOnly: true })
  return { ...reply, ...pageFields(page), ...(await workersField(ctx, task)) }
}

/** The pass just turned to the person: the result page opens, and the reply says where they read it. */
export async function withReviewShown(
  ctx: Ctx,
  reply: Result<NextPayload>,
): Promise<Result<NextPayload>> {
  if (!reply.ok || reply.data.phase !== "final" || reply.data.already === true) return reply
  const task = await requireTask(ctx)
  if (!task.ok) return reply
  const { words } = await showStop(ctx, task.data, "review the finished change")
  const message = [reply.data.message, words].filter(Boolean).join(" ")
  return ok(message === "" ? reply.data : { ...reply.data, message })
}
