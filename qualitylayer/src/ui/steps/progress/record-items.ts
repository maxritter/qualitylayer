// A factory's checks and reviews as rows: every one the stage asks for from the start, filled in as
// its record arrives. A tool that is not here and a result nobody can trust both read "Not run".

import type { CheckProgress } from "../../../core/check-progress.ts"
import type {
  CheckOutcome,
  ComponentCheckRecord,
  FactorySuiteStep,
  StageAttemptRecord,
} from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { checkName, detailOf, gistOf } from "../factory/stage-words.ts"
import { excusedChecks, executingCheck } from "../verify/checks.ts"
import { filledDetail, type StageItem, type StageItemState } from "./items.ts"
import type { FactoryPlace } from "./place.ts"

export const OUTCOME_STATE: Record<CheckOutcome, StageItemState> = {
  passed: "done",
  failed: "failed",
  "not-needed": "not-needed",
  unavailable: "not-run",
  unverified: "not-run",
}

/** The round's records; an older run kept only how each check ended. */
export function recordsOf(attempt: StageAttemptRecord | undefined): ComponentCheckRecord[] {
  if (!attempt) return []
  if (attempt.checkRecords && attempt.checkRecords.length > 0) return [...attempt.checkRecords]
  return Object.entries(attempt.telemetry.checkOutcomes).map(([stepId, outcome]) => ({
    stepId,
    component: null,
    componentDigest: null,
    point: "suite",
    resultFormat: "ql-check-result/v1",
    outcome,
    exitCode: null,
    summary: "",
    durationMs: 0,
    findings: [],
    findingsDropped: 0,
    notChecked: [],
    candidateDigest: attempt.candidate?.combinedDigest ?? "",
  }))
}

type Spec = FactoryPlace["run"]["pinnedSpec"]

function recordItem(spec: Spec, record: ComponentCheckRecord, key: string): StageItem {
  const words = detailOf(spec, record)
  const review = record.point === "review"
  // A finding already says what its reviewer said.
  const said = review && record.findings.length > 0 ? null : words
  const missed = record.notChecked.map(({ path, reason }) =>
    path ? `${path} (${reason})` : reason,
  )
  return {
    key,
    title: checkName(spec, record),
    state: OUTCOME_STATE[record.outcome],
    gist: gistOf(spec, record),
    detail: filledDetail({
      findings: record.findings,
      ...(said === null ? {} : review ? { text: said } : { output: said }),
      ...(missed.length > 0
        ? {
            text: [review ? said : null, `Not checked: ${missed.join(" · ")}`]
              .filter(Boolean)
              .join(" "),
          }
        : {}),
    }),
  }
}

/** `12 of 40 test files`, while the project's own tests run. */
export function runningFiles(check: CheckProgress | null): string | undefined {
  const total = check?.files.total ?? null
  return check === null || total === null ? undefined : `${check.files.done} of ${total} test files`
}

const isProjectChecks = (step: FactorySuiteStep) =>
  step.kind === "builtin" && step.use === "project-checks"

/** The checks of the stage's suite. While it runs, its live file counts; its records count after. */
export function checkItems(
  task: Pick<TaskDetail, "suiteProgress" | "checkProgress" | "stops" | "verifyActivity">,
  { run, stage, attempt }: FactoryPlace,
): StageItem[] {
  const spec = run.pinnedSpec
  const records = recordsOf(attempt).filter((record) => record.point !== "review")
  const live = task.suiteProgress?.attemptId === attempt?.attemptId ? task.suiteProgress : undefined
  const steps = (spec.suites?.[stage.suite ?? ""]?.steps ?? []).filter(
    (step) => step.enabled !== false,
  )
  // What is known of the latest checks says nothing about an earlier round.
  const newest = run.attempts.findLast((each) => each.stageId === stage.id)
  const excused = newest?.attemptId === attempt?.attemptId ? excusedChecks(task) : null
  const planned = steps.map((step): StageItem => {
    const key = `check-${step.id}`
    const at = live?.steps[step.id]
    const record = records.findLast((each) => each.stepId === step.id)
    if (record && !live) {
      const item = recordItem(spec, record, key)
      const known = excused !== null && isProjectChecks(step) && record.outcome === "failed"
      return known ? { ...item, state: "done", gist: excused } : item
    }
    const gist =
      at && !at.outcome && isProjectChecks(step)
        ? runningFiles(executingCheck(task.checkProgress))
        : undefined
    return {
      key,
      title: checkName(spec, {
        stepId: step.id,
        component: step.kind === "component" ? step.component : null,
      }),
      state: at ? (at.outcome ? OUTCOME_STATE[at.outcome] : "working") : "waiting",
      ...(at ? { since: at.started, ...(at.outcome ? {} : { word: "running" }) } : {}),
      ...(gist ? { gist } : {}),
    }
  })
  // A record of a check the pinned suite does not name (an older run) is never dropped.
  const known = new Set(steps.map((step) => step.id))
  const rest = records.filter((record) => !known.has(record.stepId))
  return [
    ...planned,
    ...(live ? [] : rest.map((each) => recordItem(spec, each, `check-${each.stepId}`))),
  ]
}

/** The reviews the stage asks for, with the verdict each fresh reviewer recorded. */
export function reviewItems(
  { run, stage, attempt }: FactoryPlace,
  ids: readonly string[] = stage.parallel ?? [],
): StageItem[] {
  const spec = run.pinnedSpec
  const records = attempt?.checkRecords?.filter((record) => record.point === "review") ?? []
  // Reviewers are the working agent's own helpers: a stage's worker names the agent they run on.
  const agent = run.bindings?.[attempt?.workerId ?? stage.worker]?.resolvedAgent ?? undefined
  return ids.map((id): StageItem => {
    const key = `review-${id}`
    const record = records.findLast((each) => each.stepId === id)
    if (record) {
      const read = record.outcome === "passed" || record.outcome === "failed"
      return { ...recordItem(spec, record, key), ...(read && agent ? { agent } : {}) }
    }
    const handed = attempt?.reviewAssignments?.findLast((each) => each.reviewId === id)
    return {
      key,
      title: checkName(spec, { stepId: id, component: null }),
      state: handed ? "working" : "waiting",
      ...(handed ? { since: handed.at, ...(agent ? { agent } : {}) } : {}),
    }
  })
}
