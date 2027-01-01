// Verify of the payments story at each of its moments: the checks and reviewers with where each stands, the
// check that runs or stayed red, and the file QualityLayer writes of it.

import type { VerificationRun } from "../../../core/review/screen-evidence.ts"
import type { VerifyCheck } from "../../../core/verify-activity.ts"
import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf } from "../live-rows.ts"
import { screenFile } from "../recorded-screens.ts"
import type { Area } from "./area.ts"
import { TASK_FILES } from "./documents.ts"
import { MOMENTS, type Moment } from "./moments.ts"
import { runningChecks } from "./running-checks.ts"
import { toldMoment } from "./told.ts"
import {
  demoLanes,
  LEFT_RED,
  RED_BEFORE,
  type VerifyStage,
  verifyStageOf,
  verifyText,
} from "./verify-docs.ts"

const MINUTE = 60_000

/** The recorded screens, and the result each of them shows. */
const SHOWN = { "order-built": 7, "pending-built": 5 } as const

const passed = (command: string): VerifyCheck => ({ command, exit: 0, outcome: "passed" })
const failed = (command: string): VerifyCheck => ({ command, exit: 1, outcome: "failed" })

/** The project's checks as they ended on the code under review. */
function checkReceipt(stage: VerifyStage): NonNullable<TaskDetail["verifyActivity"]> {
  const checked = { head: "a41c9e2", branch: "fix/double-charges" }
  return {
    projectChecks: {
      at: Date.now() - 25 * MINUTE,
      checked,
      checkout: checked,
      commands: [
        ...["npm run typecheck", "npm run lint", "npm test"].map(passed),
        stage === "red" ? failed(RED_BEFORE.name) : passed("npm run build"),
        ...(stage === "left" ? [failed(LEFT_RED.name)] : []),
      ],
    },
  }
}

/** The events of Verify, laid over the moment's task. */
function verifyEvents(task: TaskDetail, moment: Moment, review: boolean) {
  const at = (ago: number) => Date.now() - ago * MINUTE
  const began = moment === "verify-running" ? 4 : review ? 70 : 25
  return [
    ...task.events,
    { event: "stage", from: "implement", to: "verify", ts: at(began) },
    ...(review
      ? [
          { event: "verify_result", passed: true, ts: at(30) },
          { event: "verify_ready", ts: at(29) },
        ]
      : []),
    ...(moment === "verify-rechecking" ? [{ event: "verify_reopened", ts: at(8) }] : []),
  ]
}

/** The screens the agent recorded on the code that passed: the ones the result page shows. */
export function demoVerificationRuns(moment: Moment): VerificationRun[] {
  const { stage, waits } = MOMENTS[moment]
  if ((stage !== "shipped" && waits !== "final") || moment === "verify-light-ready") return []
  return [
    {
      run: "it1",
      mode: "scripted",
      at: Date.now() - 30 * MINUTE,
      passed: true,
      files: (Object.entries(SHOWN) as [keyof typeof SHOWN, number][]).map(([shot, point]) => ({
        file: screenFile(shot),
        kind: "picture" as const,
        cites: `Done means ${point}`,
        at: Date.now() - 31 * MINUTE,
      })),
    },
  ]
}

export const verify: Area = {
  documents: {
    get [TASK_FILES.verify]() {
      return verifyText(toldMoment())
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    const stage = verifyStageOf(moment)
    if (stage === null) return task
    const running = stage === "running"
    return {
      ...task,
      verifyLanes: demoLanes(stage),
      ...(moment === "verify-rechecking"
        ? { live: liveReportOf(signalsOf("claude-code", Date.now())) }
        : {}),
      ...(running
        ? { checkProgress: runningChecks(Date.now()) }
        : { verifyActivity: checkReceipt(stage) }),
      events: verifyEvents(task, moment, MOMENTS[moment].waits === "final"),
      records: running ? [] : ["checks-all.txt", "checks.md"],
      evidence: (Object.keys(SHOWN) as (keyof typeof SHOWN)[]).map((shot) =>
        screenFile(shot).slice("evidence/".length),
      ),
    }
  },
}
