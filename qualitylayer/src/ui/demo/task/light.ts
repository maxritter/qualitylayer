// The demo's small change, "Show invoice dates in the customer's time zone": it crosses no trust boundary, so the
// project's checks, one command and four pictures prove it and no reviewer is due. It runs on the demo task with only
// what makes it small changed.

import type { LaneRow } from "../../../core/pages/lanes.ts"
import type { Flow } from "../../../core/scaling.ts"
import type { ProofRow } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf, todoOf } from "../live-rows.ts"
import type { DemoPageKey } from "../pages/index.ts"
import { ACCEPTANCE_OUTPUT } from "../pictures.ts"
import { screenFile } from "../recorded-screens.ts"
import { checksPassed } from "../result.ts"
import { invoiceDatesWalkthrough } from "../small-changes.ts"
import { agreementText, buildText, resultText } from "../step-text.ts"
import { type DemoPoint, proofRow } from "../stops.ts"
import type { Area } from "./area.ts"
import { TASK_FILES } from "./documents.ts"
import { isLight, type Moment } from "./moments.ts"
import { stepPage } from "./page.ts"
import { runningChecks } from "./running-checks.ts"
import { scansLane } from "./verify-docs.ts"

const TITLE = "Show invoice dates in the customer's time zone"

/** No second opinion. */
const LIGHT_FLOW: Flow = {
  planReview: false,
  changeSecondOpinion: false,
}

export const LIGHT_PAGES: Record<"plan" | "verify", DemoPageKey> = {
  plan: "invoice-dates/plan",
  verify: "invoice-dates/verify",
}

/** The task tells the small change, wherever it stands now. */
export const isSmallChange = ({ stops }: Pick<TaskDetail, "stops">): boolean =>
  stops?.plan?.page?.revision === LIGHT_PAGES.plan

const lightLanes = (ready: boolean): LaneRow[] => [
  { ...checksPassed(372), ...(ready ? {} : { state: "running", result: "" }) },
  scansLane(),
]

const TEST = "npm test -- tests/invoicing/dates.test.ts"

const POINTS: DemoPoint[] = [
  {
    n: 1,
    title: "An invoice made at 5:00 in Tokyo on 1 November says 1 November",
    command: TEST,
    evidence: [{ file: `records/${ACCEPTANCE_OUTPUT.dates}`, kind: "output" }],
  },
  {
    n: 2,
    title: "The page, the PDF and the email show the same date",
    evidence: (["date-page-tokyo", "date-pdf-tokyo", "date-email-tokyo"] as const).map((name) => ({
      file: screenFile(name),
      kind: "picture" as const,
    })),
  },
  {
    n: 3,
    title: "Without a time zone the date stays in UTC and says so",
    evidence: [{ file: screenFile("date-page-none"), kind: "picture" }],
  },
]

/** The pictures were taken while the agent tested; the command runs again with the project's checks. */
export const lightRows = (at: Moment): ProofRow[] =>
  POINTS.map((point) =>
    proofRow(point, at === "verify-light" && point.command !== undefined ? "checking" : "proven"),
  )

const TODO = [
  "Find the day an invoice was made, where the customer is",
  "Print it in the PDF",
  "Show it on the invoice page",
  "Keep it with a test for Tokyo, Berlin and no time zone",
]
const SAID = [
  "The page, the PDF and the email each format the date themselves. One function can serve all three.",
  "The PDF says 1 November for the Tokyo invoice now.",
]

const building = (now: number): Pick<TaskDetail, "live" | "taskProgress"> => ({
  taskProgress: { lines: SAID.map((line, at) => ({ line, at: now - (4 - at * 3) * 60_000 })) },
  live: liveReportOf(
    signalsOf("claude-code", now, {
      tool: { at: now - 2_000, words: "Editing apps/web/src/invoices/InvoicePage.tsx" },
      todo: todoOf(TODO, 2, now),
    }),
  ),
})

const WHY =
  "An invoice carries the date of the server's clock, which can be a day off for the customer."

const PLAN = agreementText({
  title: TITLE,
  type: "feature",
  summary: `${WHY} After this change the page, the PDF and the email show the date in the customer's time zone.`,
  done: POINTS.map(({ title }) => `${title}.`),
  out: ["Asking customers for their time zone"],
  decisions: ["Without a time zone the date stays in UTC and says so."],
  decided: [],
  reviews: "Not read by a second agent: the change is small.",
  checks: ["npm run typecheck", "npm run lint", "npm test"],
})

/** The three files of the small change at a moment. */
function filesAt(moment: Moment): Record<string, string> {
  const files = invoiceDatesWalkthrough().files.map(({ path }) => path)
  return {
    [TASK_FILES.plan]: PLAN,
    [TASK_FILES.implement]: buildText(TITLE, {
      slices: [["The date where the customer is", TODO]],
      ticked: moment === "impl-light" ? 2 : undefined,
      said: SAID,
      files: moment === "impl-light" ? files.slice(0, 2) : files,
    }),
    [TASK_FILES.verify]: resultText(TITLE, {
      why: WHY,
      changed: "The page, the PDF and the email ask one function for the date.",
      proof: lightRows(moment),
      checks:
        moment === "verify-light"
          ? []
          : [
              "`npm run typecheck`: passed",
              "`npm run lint`: passed",
              "`npm test`: passed",
              "Betterleaks: nothing found",
              "OpenGrep: nothing found",
            ],
    }),
  }
}

export const light: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (!isLight(moment)) return task
    const now = Date.now()
    const files = filesAt(moment)
    return {
      ...task,
      title: TITLE,
      branch: "fix/invoice-dates",
      flow: LIGHT_FLOW,
      answeredQuestions: [],
      pages: task.pages?.map((page) =>
        page.exists ? stepPage(page.step, files[page.name] ?? null) : page,
      ),
      ...(moment === "impl-light"
        ? {
            ...building(now),
            session: task.session && { ...task.session, since: now - 6 * 60_000 },
          }
        : {}),
      ...(task.stage === "verify"
        ? { verifyLanes: lightLanes(moment === "verify-light-ready"), verifyActivity: undefined }
        : {}),
      ...(moment === "verify-light" ? { checkProgress: runningChecks(now) } : {}),
    }
  },
}
