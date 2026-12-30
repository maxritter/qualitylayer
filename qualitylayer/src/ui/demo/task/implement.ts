// The build of the usage-billing story: what the agent reports of itself at each moment (its task list, its helper,
// its last lines), and the file QualityLayer writes of it. The App's page of the build shows the same as it happens.

import type { LiveSignals } from "../../../core/live/liveness.ts"
import type { Need } from "../../../core/need/need.ts"
import type { TaskDetail } from "../../api.ts"
import { helperOf, liveReportOf, todoOf } from "../live-rows.ts"
import { buildText, type DemoSlices } from "../step-text.ts"
import type { Area } from "./area.ts"
import { demoFiles } from "./diffs.ts"
import { TASK_FILES } from "./documents.ts"
import { MOMENTS, type Moment } from "./moments.ts"
import { BUILDS, type BuildPoint, SAID_LAST } from "./story-data.ts"
import { toldMoment } from "./told.ts"

const MIN = 60_000

/** How far the build is at a moment: null once it is done. */
const buildAt = (moment: Moment): BuildPoint | null => {
  if (MOMENTS[moment].stage !== "implement") return null
  return moment === "impl-first" || moment === "impl-light" ? BUILDS.first : BUILDS.third
}

const SLICES: DemoSlices = [
  [
    "Every request is counted once",
    [
      "Count a request at the gateway",
      "Count a retry once",
      "Measure what counting costs a request",
    ],
  ],
  [
    "Invoices from the usage ledger",
    [
      "Add up usage every five minutes and keep each total",
      "Compare October with the real invoices",
      "Keep every seat invoice the same, byte for byte",
    ],
  ],
  [
    "Customers see and set their limit",
    [
      "Show use and limit on the Plan and limits page",
      "Save a limit and apply it from the next five-minute total",
      "Send the emails at 80 % and at the limit",
    ],
  ],
  [
    "Finance switches an account",
    [
      "Show both invoices side by side before the switch",
      "Let finance switch, and refuse support staff",
      "Keep who switched and why in the audit log",
    ],
  ],
]

/** `02-implement.md` as far as the build is; whole for null. */
function implementText(build: BuildPoint | null): string {
  const said =
    build === null ? [...BUILDS.first.said, ...BUILDS.third.said, ...SAID_LAST] : build.said
  const files = demoFiles().map(({ path }) => path)
  return buildText("Usage-based billing", {
    slices: SLICES,
    ticked: build?.ticked,
    said,
    files: files.slice(0, build?.files),
  })
}

export const IMPLEMENT_CHECKS = `# Checks

- all · 7d2e9b4 · \`npm run typecheck\` · exit 1 · 17.2s
- all · a41c9e2 · \`npm run typecheck\` · exit 0 · 18.0s
- all · a41c9e2 · \`npm run lint\` · exit 0 · 8.6s
- all · a41c9e2 · \`npm test\` · exit 0 · 612.4s
- all · a41c9e2 · \`npm run build\` · exit 0 · 48.1s
`

/** The one thing only the person can set: the build goes on without it. */
export const STRIPE_KEY: Need = {
  for: "stripe",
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
  opened: Date.now() - 12 * MIN,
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
export const THIRD_TODO = [
  "Read the limits code and its tests",
  "Return each account's use and limit",
  "Write the failing test for a saved limit",
  "Save a limit on the Plan and limits page",
  "Apply it from the next five-minute total",
  "Run the billing tests",
]

/** How many files a build has written: its agent's own task list says how far it is. */
export function writtenFiles(task: Pick<TaskDetail, "live">): number {
  const first = task.live?.signals?.todo?.items[0]?.text
  if (first === undefined) return 0
  return first === FIRST_TODO[0] ? BUILDS.first.files : BUILDS.third.files
}

/** The agent's signs of life at a moment: working a few seconds ago, quiet for seven minutes, or gone. */
function signalsAt(moment: Moment, now: number): LiveSignals {
  const quiet = moment === "impl-quiet"
  const gone = moment === "impl-stopped"
  const limited = moment === "impl-limit"
  const first = moment === "impl-first"
  const last = lastSign(moment, now)
  const editing = first ? "editing window.ts" : "editing limits.ts"
  return {
    agent: "claude-code",
    session: "demo-session",
    sessionId: "8eb6b210-4f15-4f64-a3a0-6f1c6c5fdc01",
    hook: {
      at: last,
      event: gone ? "SessionEnd" : "PostToolUse",
      words: gone ? "" : quiet ? "running the full test suite" : editing,
    },
    tool: null,
    transcript: last,
    cli: null,
    question: null,
    process: gone ? "gone" : "alive",
    stoppedAt: gone ? last : null,
    end: gone ? { at: last, kind: "session-end" } : null,
    // A stopped lead has no helper at work, and a lead is only quiet while none is.
    agents:
      gone || quiet || limited || first
        ? []
        : [helperOf("Find every page that shows a limit today", now)],
    ...(limited
      ? {
          limit: {
            at: last,
            resetsAt: now + 113 * MIN,
            resumeAt: now + 114 * MIN,
            window: "session",
          },
        }
      : {}),
    todo: first ? todoOf(FIRST_TODO, 1, now) : todoOf(THIRD_TODO, 3, now),
  }
}

const SILENT: ReadonlySet<Moment> = new Set(["impl-quiet", "impl-stopped", "impl-limit"])

const lastSign = (moment: Moment, now: number): number =>
  now - (SILENT.has(moment) ? 7 * MIN : 4_000)

/** What the agent wrote between its tool calls, the last a moment before its last sign of life. */
export const saidLines = (build: BuildPoint, last: number): TaskDetail["taskProgress"] => ({
  lines: build.said.map((line, at) => ({
    line,
    at: last - (build.said.length - at) * (build.minutes > 10 ? 4 : 1.5) * MIN,
  })),
})

const BUILDING: ReadonlySet<Moment> = new Set([
  "impl-first",
  "now",
  "plan-changed",
  "impl-stopped",
  "impl-limit",
  "impl-need",
  "impl-quiet",
])

/** The build began minutes ago while it runs, and that morning once it is done. */
function withBuildBegun(task: TaskDetail, moment: Moment): TaskDetail {
  const { stage, starting } = MOMENTS[moment]
  if (stage === "plan" || starting) return task
  const ts = Date.now() - (buildAt(moment)?.minutes ?? 360) * MIN
  return {
    ...task,
    events: [{ event: "stage", from: "plan", to: "implement", ts }, ...task.events],
  }
}

export const implement: Area = {
  documents: {
    get [TASK_FILES.implement]() {
      return implementText(buildAt(toldMoment()))
    },
  },
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    const begun = withBuildBegun(task, moment)
    const build = buildAt(moment)
    if (!BUILDING.has(moment) || build === null) return begun
    const now = Date.now()
    return {
      ...begun,
      session: begun.session && { ...begun.session, since: now - build.minutes * MIN },
      taskProgress: saidLines(build, lastSign(moment, now)),
      records: [],
      evidence: [],
      live: {
        ...liveReportOf(signalsAt(moment, now)),
        needs: moment === "impl-need" ? [STRIPE_KEY] : [],
      },
    }
  },
}
