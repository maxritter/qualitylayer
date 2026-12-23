// The demo's review-only tasks: someone else's pull request, reviewed (`?review=pr`), or the same change as
// the person's own branch (`?review=branch`), or still running (`?review=running`, `&at=read|checks|reviewer`
// for its stage). A review started from
// + in the demo takes the pull request's record. Fictional project, as the rest of the demo.

import type { LineFinding } from "../../core/review/findings.ts"
import type { ReviewOnlyRecord, ReviewStart } from "../../core/review/review-only.ts"
import type { ReviewProgress } from "../../core/review/review-only-progress.ts"
import { factsWords } from "../../core/stop/facts-words.ts"
import { REVIEW_STOP } from "../../core/stop/names.ts"
import type { StopFacts, StopView } from "../../core/stop/types.ts"
import type { TaskDetail } from "../api.ts"
import { NO_FACTORY } from "./identity.ts"
import { liveReportOf, signalsOf } from "./live-rows.ts"
import { usageExportStats } from "./small-changes.ts"
import { demoStopPage, stopView } from "./stops.ts"
import { DEMO_TASK_ID } from "./task/index.ts"

const START: ReviewStart = {
  source: {
    kind: "pull-request",
    number: 431,
    url: "https://github.com/acme/platform/pull/431",
    by: "dana-k",
    canWrite: true,
    branch: "feat/usage-export",
    base: "main",
    title: "Usage export as CSV",
  },
  head: "9f3c2a1",
  stats: usageExportStats(),
  mine: false,
}

export const DEMO_REVIEW: ReviewOnlyRecord = {
  ...START,
  why: "Finance can export one account's usage for a billing month as a CSV file.",
  from: "from the pull request and issue #428",
  points: [
    {
      id: "P1",
      text: "One line for each meter and day of the month",
      state: "holds",
      how: "ran",
    },
    { id: "P2", text: "Amounts match the invoice to the cent", state: "holds", how: "ran" },
    { id: "P3", text: "Only an account's owner or Finance can export", state: "holds", how: "ran" },
    {
      id: "P4",
      text: "An account without usage gets the first line alone",
      state: "fails",
      how: "ran",
      seen: "The request answers 500: the average divides by zero.",
    },
    {
      id: "P5",
      text: "A month that is still open is refused with a clear message",
      state: "holds",
      how: "ran",
    },
    { id: "P6", text: "The invoice exports we have stay as they are", state: "holds", how: "read" },
  ],
  findings: [
    {
      id: "F1",
      kind: "bug",
      text: "An account without usage gets an error instead of a file",
      path: "src/billing/export/totals.ts",
      line: 47,
      proof: "Reproduced: GET /accounts/acct_0/usage.csv?month=2026-11 answers 500.",
    },
    {
      id: "F2",
      kind: "note",
      text: "The month follows our server's clock, not the customer's",
      path: "src/billing/export/range.ts",
      line: 16,
      proof:
        "Read, not tried: with our server on UTC, an account in Auckland misses the first 13 hours of its month and gets 13 hours of the next.",
    },
  ],
  checks: [
    { name: "bun test", result: "passed", detail: "418 tests" },
    { name: "tsc --noEmit", result: "passed", detail: "no errors" },
    { name: "biome check", result: "passed", detail: "6 files" },
    { name: "Security scans", result: "passed", detail: "secrets, dependencies, risky code" },
  ],
  took: "14 min",
  comment: {
    text: [
      "Reviewed with QualityLayer at 9f3c2a1 (4 commits).",
      "",
      "5 of 6 points from the description and #428 hold: four when run, one read in the code. One does not:",
      "",
      "- An account with no usage answers 500 instead of a header-only file. `src/billing/export/totals.ts:47` divides by the row count. Reproduced with `GET /accounts/acct_0/usage.csv?month=2026-11`.",
      "",
      "Worth a look: `src/billing/export/range.ts:16` reads the month in the server's time zone, not the account's. An account in Auckland would miss the first 13 hours of its month and get 13 hours of the next.",
      "",
      "Tests, types, lint and security scans pass.",
    ].join("\n"),
    posted: null,
  },
  independent: true,
}

/** The same change as the person's own branch, before a pull request: no comment, and a fix they can start. */
const OWN: ReviewOnlyRecord = {
  ...DEMO_REVIEW,
  source: { kind: "branch", branch: "feat/usage-export", base: "main" },
  from: "from the branch's commits and issue #428",
  comment: null,
  mine: true,
}

/** The stop of a review: its page, how many promises hold, and nothing to approve. */
const reviewStop = (record: ReviewOnlyRecord | null): StopView => {
  const facts = record === null ? null : demoReviewFacts(record)
  return stopView(REVIEW_STOP, {
    state: record === null ? "working" : "open",
    page:
      record === null
        ? null
        : demoStopPage(
            REVIEW_STOP,
            record.mine ? "usage-export/review-own" : "usage-export/review",
          ),
    facts,
  })
}

const demoReviewFacts = ({ points, checks }: ReviewOnlyRecord): StopFacts => {
  const proven = points.filter((point) => point.state === "holds").length
  const facts = {
    points: { proven, total: points.length, failed: points.length - proven, yours: 0 },
    checks: { passed: checks.length, failed: 0 },
    notRun: [],
    red: [],
    moved: false,
  }
  return { ...facts, words: factsWords(facts, "hold") }
}

/** The findings of a review on their lines, as the Code side draws them. */
export const reviewFindings = (record: ReviewOnlyRecord | null): LineFinding[] =>
  (record?.findings ?? []).flatMap((finding) =>
    finding.path === undefined || finding.line === undefined
      ? []
      : [
          {
            id: finding.id,
            by: "Review",
            file: finding.path,
            line: finding.line,
            what: `${finding.text}. ${finding.proof ?? ""}`.trim(),
            state: "open" as const,
          },
        ],
  )

/** The reviewer's turn is over: its session is still open, and nothing runs in it. */
const turnEnded = (agent: string) => {
  const at = Date.now() - 60_000
  return liveReportOf(
    signalsOf(agent, Date.now(), {
      hook: { at, event: "Stop", words: "" },
      transcript: at,
      end: { at, kind: "turn-end" },
    }),
  )
}

/** A task as a review-only task: one step, no Plan, no build, nothing to approve. */
export function asReviewTask(
  task: TaskDetail,
  record: ReviewOnlyRecord | null,
  start: ReviewStart = record ?? START,
): void {
  Object.assign(task, {
    ...NO_FACTORY,
    type: "review",
    stage: "chat",
    gate: null,
    action: null,
    question: null,
    // The planning questions of the task this fixture is made from.
    batch: undefined,
    needs: [],
    openItems: 0,
    progress: null,
    request: start.source.kind === "pull-request" ? start.source.url : "",
    title: "Usage export as CSV",
    branch: start.source.branch,
    files: [],
    // The Verify task this fixture is made from had its judge's helpers; a review starts with none.
    helpers: [],
    docs: [
      {
        name: "01-review.md",
        label: "Review",
        exists: record !== null,
        status: "",
        approved: false,
      },
    ],
    reviewOnly: { start, record: record === null ? null : structuredClone(record) },
    stops: { [REVIEW_STOP]: reviewStop(record) },
    // What the task this fixture is made from had decided and built.
    answeredQuestions: [],
    comments: [],
    timeline: null,
    slices: [],
    events: [],
    pages: [],
    // A saved review waits for the person under Needs you: no agent works on it.
    ...(record === null
      ? {}
      : {
          live: turnEnded(task.session?.agent ?? "claude"),
          reviewReady: true,
          session: task.session && {
            ...task.session,
            state: "waiting",
            phase: "review",
            heartbeat: Date.now() - 60_000,
          },
        }),
  })
}

/** How far a running review is: `?at=read|checks|reviewer` (default checks), as the server reads it. */
function progressAt(at: string | null): ReviewProgress {
  if (at === "read") return { stage: "read", checks: null, points: [] }
  if (at === "reviewer")
    return {
      stage: "reviewer",
      checks: Date.now() - 3 * 60_000,
      points: DEMO_REVIEW.points.map(({ id, text }) => ({ id, text })),
    }
  return { stage: "checks", checks: Date.now() - 3 * 60_000, points: [] }
}

/** The review while it runs: the change is read, the checks run, then an independent reviewer tries it. */
export function runningReview(task: TaskDetail, at: string | null): void {
  asReviewTask(task, null, START)
  if (task.reviewOnly) task.reviewOnly.progress = progressAt(at)
}

/** `?review=pr|branch|running` turns the demo's task into a review. */
export function applyReviewOnlyFixture(tasks: TaskDetail[], params: URLSearchParams): void {
  const which = params.get("review")
  if (which !== "pr" && which !== "branch" && which !== "running") return
  const task = tasks.find((item) => item.id === DEMO_TASK_ID)
  if (!task) return
  if (which === "running") {
    const at = params.get("at")
    runningReview(task, at)
    // Started a few minutes ago, as its stage suggests.
    task.created = Date.now() - (at === "read" ? 1 : at === "reviewer" ? 9 : 4) * 60_000
  } else asReviewTask(task, which === "pr" ? DEMO_REVIEW : OWN)
}
