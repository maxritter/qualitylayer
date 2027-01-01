// What a factory run needs the person for.

import type { AttentionTarget, TaskAttention } from "../../interaction/contracts.ts"
import { stageBlocked, stageGateHold, standardDecides } from "../factory-runtime/stage-hold.ts"
import { agentsHold, rechecks } from "../stop/drawing.ts"
import {
  type AttentionTaskInput,
  planApproval,
  questionsHoldPlan,
  sinceOf,
} from "./attention-task.ts"

type FactoryRun = NonNullable<AttentionTaskInput["factoryRun"]>

type Attempt = FactoryRun["attempts"][number]

function readinessAttention(
  issue: NonNullable<AttentionTaskInput["factoryReadinessIssue"]>,
  since: number,
): TaskAttention {
  return {
    kind: "factory-readiness",
    summary: issue.summary,
    actionLabel: "Fix readiness",
    target: {
      surface: "factory-readiness",
      projectId: issue.projectId,
      checkoutId: issue.checkoutId,
      factoryId: issue.factoryId,
      ...(issue.workerId ? { workerId: issue.workerId } : {}),
    },
    urgent: "amber",
    since,
  }
}

const stageTarget = (run: FactoryRun, attempt: Attempt, gateId?: string): AttentionTarget => ({
  surface: "factory-stage",
  factoryRunId: run.runId,
  stageId: attempt.stageId,
  attemptId: attempt.attemptId,
  ...(gateId === undefined ? {} : { gateId }),
})

const blockedAttention = (run: FactoryRun, attempt: Attempt, since: number): TaskAttention => ({
  kind: "factory-blocked",
  summary: attempt.recoveryAction?.label ?? attempt.error ?? `${attempt.stageLabel} needs recovery`,
  actionLabel: `Review ${attempt.stageLabel}`,
  target: stageTarget(run, attempt),
  urgent: "danger",
  since: attempt.endedAt ?? run.updatedAt ?? since,
})

/** What the open gate asks for, and what its action is called. */
function gateWords(run: FactoryRun, attempt: Attempt, publishes: boolean): [string, string] {
  if (publishes) return ["ready to create PR", "Review PR"]
  // A factory's own stage has no change to review: the person decides on what it recorded.
  return stageGateHold(run) !== null
    ? ["your decision", `Review ${attempt.stageLabel}`]
    : ["ready to approve", "Review changes"]
}

function gateAttention(
  task: AttentionTaskInput,
  run: FactoryRun,
  attempt: Attempt,
  now: number,
): TaskAttention | null {
  const gate = attempt.gates.find((g) => g.state === "pending")
  const stage = run.pinnedSpec.blueprint.stages[attempt.stageId]
  const standard = stage && gate ? standardDecides(stage, gate) : false
  // The Plan holds no change to review: its approval is the header's.
  if (standard && stage?.surface === "plan") return planApproval(task, now)
  if (standard && (rechecks(task, now) || agentsHold(task, now))) return null
  const [summary, actionLabel] = gateWords(run, attempt, gate?.kind === "publish")
  return {
    kind: "factory-gate",
    summary: `${attempt.stageLabel} · ${summary}`,
    actionLabel,
    // Verify's own page is where the person already stands, so its decision opens the diff.
    target: standard ? { surface: "change-review" } : stageTarget(run, attempt, gate?.gateId),
    urgent: "amber",
    since: run.updatedAt ?? sinceOf(task, now),
  }
}

/** What a factory run needs the person for: its setup, a stage that cannot go on, or an open gate. */
export function factoryAttention(task: AttentionTaskInput, now: number): TaskAttention | null {
  if (task.factoryReadinessIssue)
    return readinessAttention(task.factoryReadinessIssue, sinceOf(task, now))
  const run = task.factoryRun
  const attempt = run?.attempts.find((a) => a.attemptId === run.executingAttemptId)
  if (!run || !attempt) return null
  if (stageBlocked(run) !== null || run.status === "blocked-recovery")
    return blockedAttention(run, attempt, sinceOf(task, now))
  // Approve is locked until the person answers, so the questions are what needs them.
  const decides = run.status === "waiting-human" && !questionsHoldPlan(task)
  return decides ? gateAttention(task, run, attempt, now) : null
}
