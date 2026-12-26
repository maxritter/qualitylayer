// Where a stop stands: agents work on it, the person decides, it is decided, or its approval is
// switched off.

import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun, StageAttemptRecord } from "../../factory-contracts.ts"
import { FINAL, type GateFile, PLAN_TARGET, readGate } from "../gate/gate-types.ts"
import { isPersonMode } from "../review/in-review.ts"
import { readReviewRecord } from "../review/review-only-store.ts"
import type { Task } from "../task/store.ts"
import { readVerifyMode } from "../task/verify-mode.ts"
import type { Stop } from "./stops.ts"
import type { StopView } from "./types.ts"

type State = StopView["state"]

const asksOn = (gate: GateFile | null, target: string): boolean =>
  gate?.target === target && gate.decision === "pending" && gate.settled !== true

/** A stop the task's Plan or final gate decides, while the task is there. */
async function gateState(ctx: Ctx, task: Task, stop: Stop): Promise<"open" | "working"> {
  const gate = await readGate(ctx, task)
  if (stop.surface === "plan")
    return task.stage === "plan" && asksOn(gate, PLAN_TARGET) ? "open" : "working"
  return asksOn(gate, FINAL) && isPersonMode(await readVerifyMode(ctx, task)) ? "open" : "working"
}

async function withoutFactory(ctx: Ctx, task: Task, stop: Stop): Promise<State> {
  if (task.type === "review")
    return (await readReviewRecord(ctx, task)) === null ? "working" : "open"
  if (stop.surface === "plan") return task.stage === "plan" ? gateState(ctx, task, stop) : "decided"
  if (task.stage === "shipped") return "decided"
  return task.stage === "verify" ? gateState(ctx, task, stop) : "none"
}

type AttemptGate = StageAttemptRecord["gates"][number]

const SETTLED: Partial<Record<AttemptGate["state"], State>> = {
  approved: "decided",
  done: "decided",
  declined: "decided",
  skipped: "skipped",
  // Sent back: the agents redo it, here or in the stage it went back to.
  "changes-requested": "working",
}

/** A stop of the attempt that runs now, not settled yet. */
async function waitingState(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  run: ResolvedFactoryRun,
): Promise<State> {
  if (stop.surface === "plan" || stop.surface === "verify") return gateState(ctx, task, stop)
  return run.status === "waiting-human" ? "open" : "working"
}

export async function stopState(
  ctx: Ctx,
  task: Task,
  stop: Stop,
  run: ResolvedFactoryRun | null,
): Promise<State> {
  if (run === null) return withoutFactory(ctx, task, stop)
  const attempt = run.attempts.findLast((each) => each.stageId === stop.id)
  const gate = attempt?.gates.find((each) => each.gateId === stop.gate)
  if (!attempt || !gate) return "none"
  const settled = SETTLED[gate.state]
  if (settled !== undefined) return settled
  return attempt.attemptId === run.executingAttemptId ? waitingState(ctx, task, stop, run) : "none"
}
