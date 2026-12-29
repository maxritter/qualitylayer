// The demo's content for the Implement documents of the task ("Usage-based billing"): QualityLayer's summary,
// the four steps and the decisions between markers, and the agents' file with the task cards and the build
// session's notes. The App's page of the build is the list of steps; these are the files behind it.

import type { LiveSignals } from "../../../core/live/liveness.ts"
import type { Need } from "../../../core/need/need.ts"
import { when } from "../../../core/pages/render.ts"
import type { TaskDetail } from "../../api.ts"
import { helperOf, todoOf } from "../live-rows.ts"
import type { Area } from "./area.ts"
import { cardsSections } from "./cards.ts"
import { agentFilesThrough, TASK_AGENT_FILES, TASK_FILES } from "./documents.ts"
import { isLight, MOMENTS, type Moment } from "./moments.ts"
import {
  BUILD_DECISIONS,
  BUILDS,
  type BuildPoint,
  doneOf,
  SLICES,
  STEP_MINUTES,
  type StoryStep,
  TASK_COUNT,
} from "./story-data.ts"
import { toldMoment } from "./told.ts"

/** How far the build is at a moment: null once it is done. */
export const buildAt = (moment: Moment): BuildPoint | null => {
  if (MOMENTS[moment].stage !== "implement") return null
  return moment === "impl-first" || moment === "impl-light" ? BUILDS.first : BUILDS.third
}

const stepNow = (build: BuildPoint | null, step: StoryStep): string => {
  if (build === null) return "done"
  const done = doneOf(build, step)
  if (done === step.tasks.length) return "done"
  return done > 0
    ? `task ${done + 1} of ${step.tasks.length}`
    : `after ${(step.dependsOn ?? []).join(" and ")}`
}

const doneTasks = (build: BuildPoint): number => build.done.reduce((n, done) => n + done, 0)
const doneSteps = (build: BuildPoint): number =>
  SLICES.filter((step) => doneOf(build, step) === step.tasks.length).length

/** Its times are today's, written as the server's `when()` writes a time. */
const summaryOf = (build: BuildPoint | null): string =>
  build === null
    ? `${TASK_COUNT} of ${TASK_COUNT} tasks · ${SLICES.length} of ${SLICES.length} slices\nThe build is done.`
    : `${doneTasks(build)} of ${TASK_COUNT} tasks · ${doneSteps(build)} of ${SLICES.length} slices
Building now: started ${when(Date.now() - build.minutes * 60_000)}, ${build.minutes} min so far.`

const PROGRAM_DESIGN = `### The meter is one middleware with one event

Every billable route calls it after the response is sent, so a slow broker never delays a customer. Events wait on local disk for up to an hour during an outage.

\`\`\`ts
// services/gateway/meter.ts
export function meter(request: Request, plan: Plan): MeterEvent | null
\`\`\`

### What the aggregator writes

A window moves through four states, each written once.

| Window state | Written when | Carries |
|---|---|---|
| \`open\` | the first event of a window arrives | the account, meter and region |
| \`closed\` | five minutes pass | the window's count |
| \`corrected\` | a late event arrives for a closed window | a correction line for the next invoice |
| \`invoiced\` | the billing cycle ends | the invoice line's id |

### A window's key is account, meter, region and start

The key makes a replayed window a no-op in the ledger. It is kept with the window and compared before every write.`

const implementText = (build: BuildPoint | null): string => `# Implement: the build as it runs

## Summary

<!-- ql:summary -->
${summaryOf(build)}
<!-- /ql:summary -->

## Slices

<!-- ql:slices live -->
| # | Slice | In plain words | Now |
|---|---|---|---|
${SLICES.map((step) => `| ${step.n} | ${step.title} | ${step.words} | ${stepNow(build, step)} |`).join("\n")}
<!-- /ql:slices -->

## Decided while building

<!-- ql:decisions -->
${BUILD_DECISIONS.filter(({ step }) => build === null || step <= build.step)
  .map(({ step, what }) => `- Slice ${step} · ${what}.`)
  .join("\n")}
<!-- /ql:decisions -->

## Known limits

<!-- ql:limits -->
${build === null ? "- T10 · Two days in August have no gateway logs; the comparison says which." : "None."}
<!-- /ql:limits -->

${isLight(toldMoment()) ? "" : `## Program design\n\n${PROGRAM_DESIGN}\n`}`

const resumeOf = (build: BuildPoint | null): string => {
  if (build === null) return "Nothing: every step is done."
  const { step, at, task } = build
  const before = step === 1 ? "" : `${step === 3 ? "Steps 1 and 2 are" : "Step 1 is"} done. `
  return `${before}Step ${step} is at task ${at} of ${SLICES[step - 1]?.tasks.length}. Next card: ${task}, ${build.line}.`
}

const agentsText = (build: BuildPoint | null): string => `# For agents: the build, slice by slice

${cardsSections()}
## Resume

${resumeOf(build)}

## Notes

- T8 (tactical): the plan cache lives 60 seconds, so a plan change reaches every gateway within a minute; nothing you approved changes.
- T14 (tactical): a new limit counts from the next five-minute total; nothing you approved changes.

## For Verify

Open the Plan and limits page with Northwind Traders: 121,604 of 150,000 requests, and the notice at 80 %.
`

export const IMPLEMENT_CHECKS = `# Checks

- T1 · 7d2e9b4 · \`npm test -- tests/gateway/meter.test.ts\` · exit 0 · 1.7s
- T1 · 7d2e9b4 · \`npm run lint\` · exit 0 · 8.2s
- T2 · 7d2e9b4 · \`npm test -- tests/aggregator/window.test.ts\` · exit 0 · 2.4s
- T3 · 7d2e9b4 · \`npm test -- tests/ledger/usage-entry.test.ts tests/ledger/write-once.test.ts tests/ledger/region-key.test.ts\` · exit 1 · 4.1s
- T3 · a41c9e2 · \`npm test -- tests/ledger/usage-entry.test.ts tests/ledger/write-once.test.ts tests/ledger/region-key.test.ts\` · exit 0 · 4.0s
- T4 · a41c9e2 · \`npm run test:integration -- billing --timeout 120000 --reporter=dots\` · exit 0 · 92.4s
- T1 · a41c9e2 · \`npm test -- tests/gateway/meter.test.ts\` · exit 0 · 1.6s
- slice 1 · a41c9e2 · \`npm run typecheck\` · exit 0 · 18.0s
- slice 2 · a41c9e2 · \`npm test -- tests/warehouse/backfill.test.ts tests/billing/parity.test.ts\` · exit 0 · 41.8s
- all · a41c9e2 · \`npm run typecheck\` · exit 0 · 18.0s
- all · a41c9e2 · \`npm run lint\` · exit 0 · 8.6s
`

/** The one thing only the person can set: the build goes on without it, and Verify asks for it at the end. */
export const STRIPE_KEY: Need = {
  for: "T22",
  what: "A Stripe test key for the usage products",
  why: "Usage lines are sent to Stripe's test mode. The agent cannot create a key in your Stripe account.",
  kind: "secret",
  check: "stripe products list --limit 1",
  steps: [
    "In the Stripe dashboard, switch to test mode, then create a restricted key with write access to invoices.",
  ],
  place: null,
  ignored: false,
  state: "open",
  opened: Date.now() - 12 * 60_000,
  waiting: null,
  set: null,
  reopened: null,
  resolved: null,
  told: false,
}

const FIRST_TODO = [
  "Count a request at the gateway",
  "Add up usage every five minutes",
  "Keep each total in the ledger",
  "Count a retry once",
  "Measure what counting costs a request",
]
const THIRD_TODO = [
  "Read the limits code and its tests",
  "Return each account's use and limit",
  "Write the failing test for a saved limit",
  "Save a limit on the Plan and limits page",
  "Apply it from the next five-minute total",
  "Run the billing tests",
]

/** The agent's signs of life at a moment: working a few seconds ago, quiet for seven minutes, or gone. */
function signalsAt(moment: Moment, now: number): LiveSignals {
  const quiet = moment === "impl-quiet"
  const gone = moment === "impl-stopped"
  const limited = moment === "impl-limit"
  const last = now - (quiet || gone || limited ? 7 * 60_000 : 4_000)
  return {
    agent: "claude-code",
    session: "demo-session",
    sessionId: "8eb6b210-4f15-4f64-a3a0-6f1c6c5fdc01",
    hook: {
      at: last,
      event: gone ? "SessionEnd" : "PostToolUse",
      words: gone ? "" : quiet ? "running the full test suite" : "editing limits.ts",
    },
    tool: null,
    transcript: last,
    cli: null,
    question: null,
    process: gone ? "gone" : "alive",
    stoppedAt: gone ? last : null,
    end: gone ? { at: last, kind: "session-end" } : null,
    // The lead's own task list (its fourth item in hand) and the helper it started: a stopped lead has
    // neither, and a lead is only quiet while no helper of it is at work.
    agents: gone || quiet || limited ? [] : [helperOf("Explore", now)],
    ...(limited
      ? {
          limit: {
            at: last,
            resetsAt: now + 113 * 60_000,
            resumeAt: now + 114 * 60_000,
            window: "session",
          },
        }
      : {}),
    ...(gone
      ? {}
      : {
          todo: moment === "impl-first" ? todoOf(FIRST_TODO, 2, now) : todoOf(THIRD_TODO, 3, now),
        }),
  }
}

/** Where the build stands, in the words the chip and Home say. */
type Progress = NonNullable<NonNullable<TaskDetail["live"]>["progress"]>
const progressOf = (build: BuildPoint): Progress => {
  const { step, task, at } = build
  const of = SLICES[step - 1]?.tasks.length ?? 0
  return {
    slices: SLICES.length,
    slice: { n: step, at: step },
    task: { id: task, at, of },
    done: doneTasks(build),
    total: TASK_COUNT,
    underWay: 1,
    activeSlices: [step],
    activity: [
      {
        slice: step,
        task,
        line: build.line,
        at: Date.now() - 6_000,
        started: Date.now() - STEP_MINUTES * 60_000,
      },
    ],
    words: { place: `step ${step} of ${SLICES.length} · task ${at} of ${of} (${task})` },
  }
}
export const PROGRESS: Progress = progressOf(BUILDS.third)

/** The same build once its agent has stopped: nothing is under way. */
export const STOPPED_PROGRESS: Progress = {
  ...PROGRESS,
  underWay: 0,
  activeSlices: [],
  activity: [],
}

const BUILDING: ReadonlySet<Moment> = new Set([
  "impl-first",
  "now",
  "plan-changed",
  "impl-stopped",
  "impl-limit",
  "impl-need",
  "impl-quiet",
])

export const implement: Area = {
  documents: {
    get [TASK_FILES.implement]() {
      return implementText(buildAt(toldMoment()))
    },
    get [TASK_AGENT_FILES.implement]() {
      return agentsText(buildAt(toldMoment()))
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    // The Files tab's Records row starts with Implement: the raw output and the pictures saved so far.
    if (!BUILDING.has(moment)) return task
    const now = Date.now()
    return {
      ...task,
      records: moment === "impl-first" ? [] : ["it1-acceptance.txt", "checks-all.txt", "checks.md"],
      evidence: [],
      // The agents' own files, Plan to Implement: the same row counts them, never lists them.
      agents: agentFilesThrough("implement"),
      live: {
        signals: signalsAt(moment, now),
        progress:
          moment === "impl-stopped"
            ? STOPPED_PROGRESS
            : moment === "impl-first"
              ? progressOf(BUILDS.first)
              : PROGRESS,
        needs: moment === "impl-need" ? [STRIPE_KEY] : [],
        refusal: null,
        question: null,
      },
    }
  },
}
