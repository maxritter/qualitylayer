// What Verify's helpers, its running check and the build session say they are doing, lane by lane.
// The phase that follows from it is in verify-phase.ts.

import type { VerifyLaneId } from "../../../core/flow.ts"
import type { LaneRow } from "../../../core/pages/lanes.ts"
import type { VerifyCheck } from "../../../core/verify-activity.ts"
import type { TaskDetail } from "../../api.ts"
import { executingCheck, projectCheckWords } from "../verify/checks.ts"

/** What a helper or the build session reports it is doing: the line, when, and when it began. */
export type LaneActivity = { line: string; at: number | null; since?: number }

/** Which lane a helper works for, from its id and role. */
const laneOf = (id: string, role: string): VerifyLaneId | null => {
  if (id.startsWith("q-security-") || role === "security") return "security"
  if (/^j(?:\d|s)/.test(id) || role === "judge") return "judge"
  return role === "review" ? "second" : null
}

export function applyProjectReceipt(
  lanes: LaneRow[],
  rows: readonly VerifyCheck[] | undefined,
  failedResult: string | null,
  excused: string | null,
): void {
  if (!rows?.length) return
  const lane = lanes.find((row) => row.id === "checks")
  if (lane && lane.state !== "waiting") return
  const receipt: LaneRow = {
    id: "checks",
    who: "QualityLayer",
    state: excused !== null || rows.every((row) => row.outcome === "passed") ? "done" : "fail",
    result: excused ?? failedResult ?? projectCheckWords(rows),
  }
  if (lane) Object.assign(lane, receipt)
  else lanes.push(receipt)
}

function applyHelperActivity(
  task: TaskDetail,
  lanes: LaneRow[],
  activity: Partial<Record<VerifyLaneId, LaneActivity>>,
  active: boolean,
): void {
  for (const helper of task.helpers) {
    if (helper.state !== "running") continue
    const lane = laneOf(helper.id, String(helper.role ?? ""))
    if (!lane || !helper.line || helper.line.toLowerCase() === "done") continue
    activity[lane] = {
      line: helper.line,
      at: helper.at ?? helper.started ?? null,
      ...(helper.started ? { since: helper.started } : {}),
    }
    const row = lanes.find((entry) => entry.id === lane)
    if (row && active) row.state = "running"
  }
}

function isTaskReportCurrent(
  report: NonNullable<TaskDetail["taskProgress"]>,
  entered: number | null,
  fixingMode: boolean,
): boolean {
  const stepMatches =
    report.step === "verify" ||
    (report.step === undefined && entered !== null && report.at >= entered)
  if (!stepMatches) return false
  return entered === null || report.at >= entered || fixingMode
}

function applyTaskReport(
  task: TaskDetail,
  lanes: LaneRow[],
  activity: Partial<Record<VerifyLaneId, LaneActivity>>,
  entered: number | null,
  fixingMode: boolean,
): void {
  const report = task.taskProgress
  if (!report || !isTaskReportCurrent(report, entered, fixingMode)) return
  const lane =
    lanes.find((row) => row.state === "running")?.id ??
    lanes.find((row) => row.id !== "fix" && row.state !== "done" && row.state !== "skipped")?.id ??
    "checks"
  if (!activity[lane] || report.at > (activity[lane]?.at ?? 0)) {
    activity[lane] = { ...activity[lane], line: report.line, at: report.at }
  }
}

export function collectVerifyActivity(
  task: TaskDetail,
  lanes: LaneRow[],
  active: boolean,
  entered: number | null,
  fixingMode: boolean,
): Partial<Record<VerifyLaneId, LaneActivity>> {
  const activity: Partial<Record<VerifyLaneId, LaneActivity>> = {}
  applyHelperActivity(task, lanes, activity, active)
  const check = executingCheck(task.checkProgress)
  if (check && active) {
    activity.checks = {
      line:
        check.files.total !== null
          ? `${check.command} · ${check.files.done} of ${check.files.total} test files`
          : `command ${check.i} of ${check.of}`,
      at: check.updated ?? check.started,
      since: check.started,
    }
    const row = lanes.find((entry) => entry.id === "checks")
    if (row) row.state = "running"
  }
  if (active && task.verifyActivity?.judgeRefusal) {
    const judge = lanes.find((entry) => entry.id === "judge")
    if (judge?.state === "waiting") {
      judge.state = "fail"
      judge.result = "Could not start"
    }
  }
  if (active) applyTaskReport(task, lanes, activity, entered, fixingMode)
  return activity
}
