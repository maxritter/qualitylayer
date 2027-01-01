// A factory's checks as rows: every one the stage's suite names from the start, filled in as its record
// arrives.

import type { CheckProgress } from "../../../core/check-progress.ts"
import type { ComponentCheckRecord, FactorySuiteStep } from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { checkName } from "../factory/stage-words.ts"
import { excusedChecks, executingCheck } from "../verify/checks.ts"
import type { StageItem } from "./items.ts"
import type { FactoryPlace } from "./place.ts"
import {
  idleHere,
  isSettled,
  OUTCOME_STATE,
  recordItem,
  recordsOf,
  type Spec,
  stoodBefore,
} from "./record-items.ts"

type SuiteTask = Pick<
  TaskDetail,
  | "suiteProgress"
  | "checkProgress"
  | "stops"
  | "verifyActivity"
  | "settledRecords"
  | "notDue"
  | "passedBefore"
>

/** `12 of 40 test files`, while the project's own tests run. */
export function runningFiles(check: CheckProgress | null): string | undefined {
  const total = check?.files.total ?? null
  return check === null || total === null ? undefined : `${check.files.done} of ${total} test files`
}

const isProjectChecks = (step: FactorySuiteStep) =>
  step.kind === "builtin" && step.use === "project-checks"

const keyOf = (stepId: string) => `check-${stepId}`

/** A check that ended: its record, unless what failed is not this change's to fix. */
function recordedItem(
  spec: Spec,
  step: FactorySuiteStep,
  record: ComponentCheckRecord,
  excused: string | null,
  settled: boolean,
): StageItem {
  const item = recordItem(spec, record, keyOf(step.id))
  if (settled) return { ...item, state: "left" }
  const known = excused !== null && isProjectChecks(step) && record.outcome === "failed"
  return known ? { ...item, state: "done", gist: excused } : item
}

/** A check the running suite reported on, or one that still waits. */
function liveItem(
  spec: Spec,
  step: FactorySuiteStep,
  live: SuiteTask["suiteProgress"],
  running: CheckProgress | null,
): StageItem {
  const row = {
    key: keyOf(step.id),
    title: checkName(spec, {
      stepId: step.id,
      component: step.kind === "component" ? step.component : null,
    }),
  }
  const at = live?.steps[step.id]
  if (!at) return { ...row, state: "waiting" }
  if (at.outcome)
    return {
      ...row,
      // One nobody requires holds nothing up; how much it found stands here with its record.
      state: at.outcome === "failed" && !step.required ? "done" : OUTCOME_STATE[at.outcome],
      since: at.started,
      ...(at.off ? { word: "Not run" } : {}),
    }
  const gist = isProjectChecks(step) ? runningFiles(running) : undefined
  return {
    ...row,
    state: "working",
    since: at.started,
    word: "running",
    ...(gist ? { gist } : {}),
  }
}

/** One that passed on this very code already stands as passed, also while it runs once more. */
const keptItem = (item: StageItem, passed: boolean): StageItem =>
  passed && (item.state === "waiting" || item.state === "working")
    ? { key: item.key, title: item.title, state: "done" }
    : item

/** The checks of the stage's suite. While it runs, its live file counts; its records count after. */
export function checkItems(task: SuiteTask, { run, stage, attempt }: FactoryPlace): StageItem[] {
  const spec = run.pinnedSpec
  const records = recordsOf(attempt).filter((record) => record.point !== "review")
  const live = task.suiteProgress?.attemptId === attempt?.attemptId ? task.suiteProgress : undefined
  const ahead = (step: FactorySuiteStep, now: SuiteTask["suiteProgress"]): StageItem =>
    keptItem(
      liveItem(spec, step, now, executingCheck(task.checkProgress)),
      stoodBefore(task, { run, attempt }, step.id),
    )
  const steps = (spec.suites?.[stage.suite ?? ""]?.steps ?? []).filter(
    (step) => step.enabled !== false,
  )
  // What has nothing to do on this change never stands in the list, so no row of it goes again.
  const listed = (step: FactorySuiteStep) => !idleHere(task, { run, attempt }, step.id)
  if (live) return steps.filter(listed).map((step) => ahead(step, live))
  // What is known of the latest checks says nothing about an earlier round.
  const newest = run.attempts.findLast((each) => each.stageId === stage.id)
  const excused = newest?.attemptId === attempt?.attemptId ? excusedChecks(task) : null
  const planned = steps.filter(listed).map((step) => {
    const record = records.findLast((each) => each.stepId === step.id)
    return record
      ? recordedItem(spec, step, record, excused, isSettled(task, attempt, record))
      : ahead(step, undefined)
  })
  // A record of a check the pinned suite does not name (an older run) is never dropped.
  const known = new Set(steps.map((step) => step.id))
  const rest = records.filter((record) => !known.has(record.stepId))
  return [...planned, ...rest.map((each) => recordItem(spec, each, keyOf(each.stepId)))]
}
