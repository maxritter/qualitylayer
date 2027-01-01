// The factory a task's summary names, with the stage that runs now and the gate that holds it.

import type { readTaskFactoryRun } from "../core/factory-runtime/pin-store.ts"
import { stageBlocked, stageGateHold } from "../core/factory-runtime/stage-hold.ts"
import type { Task } from "../core/task/store.ts"
import type { TaskSummary } from "./api-types.ts"

export type FactoryRun = Awaited<ReturnType<typeof readTaskFactoryRun>>

/** Which factory runs the task; Classic for one from before factories. */
export function factoryIdentityOf(task: Task, run: FactoryRun) {
  const factoryId = run?.factoryId ?? task.factory?.id ?? null
  return {
    factoryId,
    displayName: run?.factoryName ?? factoryId ?? "Classic",
    source: run?.pinnedSpec.builtIn ? "builtin" : factoryId ? "repository" : null,
    stageCount: run?.pinnedSpec.blueprint.stageOrder.length ?? (task.layout === "three" ? 3 : null),
    runId: run?.runId ?? task.factory?.runId ?? null,
    pinDigest: run?.definitionDigest ?? task.factory?.definitionDigest ?? null,
    isClassic: task.layout === "three",
  } as const
}

/** The factory with the stage that runs now and the gate that holds it. */
export function factorySummaryOf(task: Task, run: FactoryRun): TaskSummary["factory"] {
  if (!run) {
    if (!task.factory) return undefined
    return { id: task.factory.id, name: task.factory.id, runId: task.factory.runId }
  }
  const attempt = run.attempts.find((a) => a.attemptId === run.executingAttemptId)
  const hold = stageGateHold(run)
  // A stage out of fix rounds waits for the person as a gate does: they decide on its page.
  const blocked = stageBlocked(run)?.attempt
  const gate = hold
    ? { id: hold.gate.gateId, kind: hold.gate.kind, prompt: hold.def?.prompt ?? "" }
    : blocked
      ? { id: "rounds", kind: "approve" as const, prompt: blocked.recoveryAction?.label ?? "" }
      : null
  return {
    ...factoryIdentityOf(task, run),
    id: run.factoryId,
    name: run.factoryName,
    runId: run.runId,
    kind: run.pinnedSpec.kind,
    ...(run.pinnedSpec.background ? { background: true as const } : {}),
    ...(task.factory?.why ? { why: task.factory.why } : {}),
    ...(attempt
      ? { stageId: attempt.stageId, stageLabel: attempt.stageLabel, surface: attempt.surface }
      : {}),
    ...(run.executingAttemptId === null && run.attempts.length > 0
      ? { lastStage: run.attempts.at(-1)?.stageLabel }
      : {}),
    ...(gate ? { gate } : {}),
  }
}
