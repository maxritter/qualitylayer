import type { RunRecord } from "../core/run/contracts.ts"
import { AGENT_CAPABILITIES } from "../core/run/launch-spec.ts"
import { readRun, updateRun } from "../core/run/registry.ts"
import { readEvents, type Task } from "../core/task/store.ts"
import type { Ctx } from "../ctx.ts"
import type { WorkflowController } from "./chat-workflow-handoff.ts"

export type HandoffAuthority = { current(): boolean; capable(): Promise<boolean> }

export type HandoffRequest = {
  ctx: Ctx
  id: string
  type: "feature" | "bugfix"
  expected: WorkflowController
  retry: boolean
  authority: HandoffAuthority
  fromSavedPlan: boolean
}

function runTaskId(run: RunRecord): string | undefined {
  return run.task ?? (run.purpose.kind === "task" ? run.purpose.task : undefined)
}

function supportsPicker(run: RunRecord): boolean {
  return run.agent !== "other" && AGENT_CAPABILITIES[run.agent].picker
}

function matchesExpectedRun(run: RunRecord, id: string, expected: WorkflowController): boolean {
  const sameRun =
    run.status === "running" &&
    run.generation === expected.generation &&
    run.nativeSession === expected.nativeSession
  return sameRun && !run.handedOff && runTaskId(run) === id && supportsPicker(run)
}

export function requireControlledRun(req: HandoffRequest): RunRecord {
  const run = readRun(req.ctx.home, req.expected.run)
  if (!req.authority.current() || !run || !matchesExpectedRun(run, req.id, req.expected)) {
    throw new Error(
      "The same native agent window must still control this task. Take control there and retry.",
    )
  }
  return run
}

export function matchingReceiptStatus(
  run: RunRecord,
  req: Pick<HandoffRequest, "id" | "type">,
): "pending" | "sent" | "uncertain" | null {
  const receipt = run.workflowHandoff
  if (!receipt) return null
  const same =
    receipt.task === req.id &&
    receipt.generation === run.generation &&
    receipt.nativeSession === run.nativeSession &&
    receipt.type === req.type
  return same ? receipt.status : null
}

export async function assertRetryablePromotion(
  req: HandoffRequest,
  task: Task,
  step: "plan",
): Promise<void> {
  const eventName = req.fromSavedPlan ? "plan_adopted" : "workflow_started"
  const promoted = (await readEvents(req.ctx, task)).some(
    (event) => event.event === eventName && event.from === "chat" && event.to === step,
  )
  if (!req.retry || task.stage !== step || task.type !== req.type || !promoted)
    throw new Error("Only this Chat's existing Plan handoff can be retried")
}

export function recordHandoffStatus(
  req: HandoffRequest,
  status: "pending" | "sent" | "uncertain",
): RunRecord {
  const run = requireControlledRun(req)
  return updateRun(req.ctx.home, run.id, run.generation, {
    workflowHandoff: {
      task: req.id,
      nativeSession: req.expected.nativeSession,
      generation: req.expected.generation,
      type: req.type,
      status,
    },
  })
}

export function recordFailureReceipt(
  req: HandoffRequest,
  wrote: boolean,
  cause: unknown,
): "uncertain" | "pending" {
  const message = cause instanceof Error ? cause.message : "The Plan request could not be sent"
  // Recording delivery state is an App receipt, not permission to write into a changed session.
  const latest = readRun(req.ctx.home, req.expected.run)
  if (
    latest?.generation === req.expected.generation &&
    latest.nativeSession === req.expected.nativeSession
  ) {
    updateRun(req.ctx.home, latest.id, latest.generation, {
      workflowHandoff: {
        task: req.id,
        nativeSession: req.expected.nativeSession,
        generation: req.expected.generation,
        type: req.type,
        status: wrote ? "uncertain" : "pending",
        message: message.slice(0, 2048),
      },
    })
  }
  return wrote ? "uncertain" : "pending"
}
