// A factory stage that ends in a publication waits until its pull request exists. The sheet's last step
// settles that wait here, on the server, so a closed tab leaves no stage waiting for a request that is open.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { readTaskFactoryRun } from "../factory-runtime/pin-store.ts"
import { finalLetGo } from "../gate/final-approval.ts"
import { FINAL, readGate } from "../gate/gate-types.ts"
import { advance } from "../task/machine.ts"
import { readmeFrontmatter, type Task } from "../task/store.ts"
import { shipStatePath } from "./closing-record.ts"
import { stagePublication } from "./publish-text.ts"

/**
 * A task whose run is over while its final approval still carries the closing marker reads as Verify:
 * the marker goes, and it reads as shipped. It stays behind when the process stopped between the two,
 * and when the factory had stages of its own after the approved review.
 */
export async function finishedClosing(ctx: Ctx, task: Task): Promise<boolean> {
  const closingPending = join(task.runtimeDir, "closing-pending")
  if (!(await ctx.fs.exists(closingPending))) return false
  const frontmatter = await readmeFrontmatter(ctx, task)
  const gate = await readGate(ctx, task)
  const hasState = frontmatter.stage === "shipped" && (await ctx.fs.exists(shipStatePath(task)))
  const settledFinal =
    gate?.target === FINAL && gate.decision === "approved" && gate.settled === true
  const closed = hasState && settledFinal
  if (closed) await ctx.fs.remove(closingPending)
  return closed
}

/**
 * From when the person's words about the pull request count: the final review opened, since what
 * approves it may ask for the pull request too; for a change they let go without them, the message
 * that did; else a factory's publish step began to wait.
 */
export async function askableSince(ctx: Ctx, task: Task): Promise<number | undefined> {
  const gate = await readGate(ctx, task)
  const letGo = gate?.by === "auto-mode" ? await finalLetGo(ctx, task) : null
  // Words count from after this moment, and the message itself may ask for the pull request.
  if (letGo !== null) return letGo.since - 1
  if (gate?.target === FINAL && gate.decision !== "changes") return gate.opened
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  return stagePublication(run) ? run?.updatedAt : undefined
}

/** Tell the run its publication is done. Null when it is, or nothing waited for it; else why not. */
export async function settlePublication(
  ctx: Ctx,
  task: Task,
  prUrl: string | null,
): Promise<string | null> {
  const run = await readTaskFactoryRun(ctx, task.runtimeDir).catch(() => null)
  if (run === null || !stagePublication(run)) return null
  const attempt = run.attempts.find((entry) => entry.attemptId === run.executingAttemptId)
  const gate = attempt?.gates.find((entry) => entry.state === "pending")
  if (attempt === undefined || gate === undefined) return null
  const settled = await advance(ctx, task, {
    expectedRevision: run.revision,
    inputId: randomUUID(),
    event: {
      type: "publish.confirm",
      attemptId: attempt.attemptId,
      gateId: gate.gateId,
      approvedHeadDigest: attempt.candidate?.combinedDigest ?? gate.revisionDigest,
      outcome: "done",
      decidedBy: "app",
      ...(prUrl === null ? {} : { prUrl }),
    },
  })
  if (!settled.ok) return settled.message
  await finishedClosing(ctx, task)
  return null
}
