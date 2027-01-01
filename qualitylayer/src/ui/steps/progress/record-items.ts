// What a factory's checks and reviews recorded, as rows. The reviews stand here, every one the stage asks
// for from the start, filled in as its record arrives; the checks of its suite are in suite-items.ts.
// A tool that is not here and a result nobody can trust both read "Not run".

import { unanswered } from "../../../core/stop/missed-words.ts"
import { hintWords } from "../../../core/stop/smaller-words.ts"
import {
  type CheckOutcome,
  type ComponentCheckRecord,
  isSwitchedOff,
  type StageAttemptRecord,
} from "../../../factory-contracts.ts"
import type { TaskDetail } from "../../api.ts"
import { checkName, detailOf, gistOf, onlySmaller } from "../factory/stage-words.ts"
import { filledDetail, type StageItem, type StageItemState } from "./items.ts"
import { type FactoryPlace, stageAgent } from "./place.ts"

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

export type Spec = FactoryPlace["run"]["pinnedSpec"]

export function recordItem(spec: Spec, record: ComponentCheckRecord, key: string): StageItem {
  const words = detailOf(spec, record)
  const review = record.point === "review"
  const row = { key, title: checkName(spec, record), gist: gistOf(spec, record) }
  if (unanswered(record)) return { ...row, state: "not-run", again: true }
  // A finding already says what its reviewer said.
  const said = review && record.findings.length > 0 ? null : words
  const missed = record.notChecked.map(({ path, reason }) =>
    path ? `${path} (${reason})` : reason,
  )
  return {
    ...row,
    state: onlySmaller(spec, record) ? "done" : OUTCOME_STATE[record.outcome],
    // Switched off, it holds nothing up and counts for nothing, but it was not run.
    ...(isSwitchedOff(record) ? { word: "Not run" } : {}),
    detail: filledDetail({
      findings:
        record.component === "ql/check/qlty"
          ? record.findings.map((found) => ({ ...found, message: hintWords(found.message) }))
          : record.findings,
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

/** Whether the agent settled with a reason what this record found (core/factory-runtime/settled.ts). */
export const isSettled = (
  task: Pick<TaskDetail, "settledRecords">,
  attempt: StageAttemptRecord | undefined,
  { stepId }: ComponentCheckRecord,
): boolean => task.settledRecords?.includes(`${attempt?.attemptId}/${stepId}`) === true

/** A check or review of the round at work that has nothing to do on this change. */
export const idleHere = (
  { notDue = [] }: Pick<TaskDetail, "notDue">,
  { run, attempt }: Pick<FactoryPlace, "run" | "attempt">,
  id: string,
): boolean => attempt?.attemptId === run.executingAttemptId && notDue.includes(id)

/** One that passed in an earlier stage on the very code of this round. */
export const stoodBefore = (
  { passedBefore = [] }: Pick<TaskDetail, "passedBefore">,
  { run, attempt }: Pick<FactoryPlace, "run" | "attempt">,
  id: string,
): boolean => attempt?.attemptId === run.executingAttemptId && passedBefore.includes(id)

/** Who read it: a verdict carried over from an earlier round is still its reader's. */
const readerOf = (run: FactoryPlace["run"], id: string, record?: ComponentCheckRecord) =>
  run.attempts
    .flatMap((each) => each.reviewAssignments ?? [])
    .findLast((each) => each.reviewId === id && each.candidateDigest === record?.candidateDigest)

/** A review that answered. */
function answeredItem(
  task: TaskDetail,
  { run, attempt }: FactoryPlace,
  record: ComponentCheckRecord,
  agent: string | undefined,
): StageItem {
  const read = record.outcome === "passed" || record.outcome === "failed"
  return {
    ...recordItem(run.pinnedSpec, record, `review-${record.stepId}`),
    ...(isSettled(task, attempt, record) ? { state: "left" } : {}),
    ...(read && agent ? { agent } : {}),
  }
}

/** The reviews the stage asks for, with the verdict each fresh reviewer recorded. */
export function reviewItems(
  task: TaskDetail,
  place: FactoryPlace,
  ids: readonly string[] = place.stage.parallel ?? [],
): StageItem[] {
  const { run, attempt } = place
  const spec = run.pinnedSpec
  const records = attempt?.checkRecords?.filter((record) => record.point === "review") ?? []
  // A review is run by a helper of the agent at work, or by the agent it was handed to.
  const working = stageAgent(task, place) ?? undefined
  const due = ids.filter((id) => !idleHere(task, place, id))
  return due.map((id): StageItem => {
    const key = `review-${id}`
    const record = records.findLast((each) => each.stepId === id)
    const handed = attempt?.reviewAssignments?.findLast((each) => each.reviewId === id)
    const agent = (handed ?? readerOf(run, id, record))?.by ?? working
    // Handed out again for the corrected code: the verdict on the code before it is history.
    const again = handed !== undefined && record?.candidateDigest !== handed.candidateDigest
    if (record && !again) return answeredItem(task, place, record, agent)
    return {
      key,
      title: checkName(spec, { stepId: id, component: null }),
      state: handed ? "working" : "waiting",
      ...(handed ? { since: handed.at, ...(agent ? { agent } : {}) } : {}),
    }
  })
}
