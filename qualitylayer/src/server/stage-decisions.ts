// The person's decisions on a factory's own stages, for the App's routes and the command line: decide
// a gate, let a stage that used up its fix rounds go on, or leave a publication. `wake` tells the
// task's agent to go on; the session that records the person's words itself needs no wake.

import { finishedClosing } from "../core/ship/publish-gate.ts"
import { advance } from "../core/task/machine.ts"
import type { Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { GateKey, ResolvedFactoryRun } from "../factory-contracts.ts"
import { wakeTaskSession } from "./task-wake.ts"

type Input = { expectedRevision: number; inputId: string; wake: boolean }

export async function decideStageGate(
  ctx: Ctx,
  task: Task,
  input: Input & {
    gateKey: GateKey
    decision: "approved" | "changes-requested"
    decidedBy: "app" | "cli"
    remark?: string
  },
) {
  const { expectedRevision, inputId, wake, ...decided } = input
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId,
    event: { type: "gate.decided", ...decided },
  })
  if (wake && res.ok && res.applied && !res.duplicate)
    await wakeForStageGate(ctx, task, res.run, input)
  return res
}

/** A decision at a gate other than the final approval wakes the task's agent to go on. */
async function wakeForStageGate(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  {
    gateKey,
    decision,
    remark,
  }: { gateKey: GateKey; decision: "approved" | "changes-requested"; remark?: string },
): Promise<void> {
  const stageId = run.attempts.find((a) => a.attemptId === gateKey.attemptId)?.stageId
  const gate = stageId ? run.pinnedSpec.blueprint.stages[stageId]?.gates[gateKey.gateId] : undefined
  if (!stageId || !gate || gate.final) return
  await wakeTaskSession(ctx, task, {
    kind: "factory-gate",
    runId: run.runId,
    stageId,
    gateId: gateKey.gateId,
    decision,
    ...(remark?.trim() ? { remark: remark.trim() } : {}),
  })
}

/** Run the stopped stage again, or fix once more in the stage it goes back to. */
export async function recoverStage(
  ctx: Ctx,
  task: Task,
  input: Input & { attemptId: string; action: "retry-stage" | "back" },
) {
  const { expectedRevision, inputId, wake, attemptId, action } = input
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId,
    event: { type: "recovery.resolve", attemptId, action },
  })
  const recovered = wake && res.ok && res.applied && !res.duplicate ? res.run : null
  const stageId = recovered?.attempts.find((each) => each.attemptId === attemptId)?.stageId
  if (recovered && stageId)
    await wakeTaskSession(ctx, task, {
      kind: "factory-gate",
      runId: recovered.runId,
      stageId,
      gateId: "recovery",
      decision: "changes-requested",
      remark: action === "back" ? "Fix it once more." : "Run it again.",
    })
  return res
}

/** The stage goes on without a pull request. */
export async function leavePublication(
  ctx: Ctx,
  task: Task,
  input: Omit<Input, "wake"> & {
    attemptId: string
    gateId: string
    approvedHeadDigest: string
    decidedBy: "app" | "cli"
  },
) {
  const { expectedRevision, inputId, ...left } = input
  const res = await advance(ctx, task, {
    expectedRevision,
    inputId,
    event: { type: "publish.confirm", outcome: "declined", ...left },
  })
  if (res.ok) await finishedClosing(ctx, task)
  return res
}
