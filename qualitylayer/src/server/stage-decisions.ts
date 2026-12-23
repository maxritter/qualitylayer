// The person's decisions on a factory's own stages, for the App's routes and the command line: decide
// a gate, let a stage that used up its fix rounds go on, or leave a publication. `wake` tells the
// task's agent to go on; the session that records the person's words itself needs no wake.

import type { ReducerResult } from "../core/engine-client/contract.ts"
import { withCommentRound } from "../core/gate/comment-round.ts"
import { finishedClosing } from "../core/ship/publish-gate.ts"
import { decidedVersion, keepDecidedPage, type SeenPage } from "../core/stop/decision.ts"
import type { PageStamp } from "../core/stop/page-stamp.ts"
import { type Stop, taskStops } from "../core/stop/stops.ts"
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
    /** The drawn page on the person's screen; absent for a decision made without one. */
    pageDigest?: SeenPage
  },
): Promise<ReducerResult> {
  const { expectedRevision, inputId, wake, pageDigest, ...decided } = input
  const { run, stops } = await taskStops(ctx, task)
  const stageId = run?.attempts.find((a) => a.attemptId === input.gateKey.attemptId)?.stageId
  const stop = stops.find((each) => each.id === stageId) ?? null
  const save = () =>
    advance(ctx, task, {
      expectedRevision,
      inputId,
      event: { type: "gate.decided", ...decided },
    })
  const atStop = stop !== null && stop.gate === input.gateKey.gateId
  let decidedOn: PageStamp | null = null
  /** Looked at right before the decision is saved: what is drawn from then on is a later version. */
  const saveOnPage = async (at: Stop): Promise<ReducerResult> => {
    const { version, moved } = await decidedVersion(ctx, task, at, pageDigest)
    // Only an approval is of the page that is there; what is sent back is the version they read.
    if (moved !== null && input.decision === "approved")
      return {
        ok: false,
        code: "conflict",
        message: moved,
        ...(run === null ? {} : { currentRevision: run.revision }),
      }
    decidedOn = version
    return save()
  }
  const res = atStop
    ? await withCommentRound(ctx, task, {
        stop,
        round: {
          id: input.gateKey.attemptId,
          decision: input.decision === "approved" ? "approved" : "changes",
        },
        save: () => saveOnPage(stop),
        accepted: (result) => result.ok && result.applied && !result.duplicate,
      })
    : await save()
  if (atStop && res.ok && res.applied && !res.duplicate)
    await keepDecidedPage(ctx, task, stop, {
      copy: input.decision === "approved" ? "approved" : "seen",
      version: decidedOn,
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
  if (!stageId || !gate || (gate.final && decision === "approved")) return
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
