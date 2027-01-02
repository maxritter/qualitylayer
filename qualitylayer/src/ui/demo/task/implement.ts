// The build of the payments story: what the agent reports of itself at each moment (its task list, its helper,
// its last lines), and the file QualityLayer writes of it. The App's page of the build shows the same as it happens.

import type { LiveSignals } from "../../../core/live/liveness.ts"
import type { Need } from "../../../core/need/need.ts"
import type { TaskDetail } from "../../api.ts"
import { helperOf, liveReportOf } from "../live-rows.ts"
import { buildList, buildText, type DemoSlices } from "../step-text.ts"
import type { Area } from "./area.ts"
import { CHARGE_PATH, demoFiles } from "./diffs.ts"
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

/** The slices of the build, each one commit. */
export const SLICES: DemoSlices = [
  [
    "Every payment gets a key first",
    [
      "Save the key before the charge",
      "Use the same key on a retry",
      "Refuse a second key for the same order",
    ],
  ],
  [
    "A timeout asks before it charges",
    [
      "Ask the bank about a key without an answer",
      "Charge again only if nothing was paid",
      "Park the order while the bank is down",
    ],
  ],
  [
    "The bank's messages settle payments",
    [
      "Close a payment from the bank's message",
      "Handle a message that arrives before the answer",
      "Drop the second message",
    ],
  ],
  [
    "Go live in steps",
    [
      "Show support every step of a payment",
      "Send 5 % of the payments the new way",
      "Stop by itself at the first double charge",
    ],
  ],
]

/** What each slice took: its minutes, and where its files end in the order they were written. */
const TOOK = [
  { minutes: 12, end: 7 },
  { minutes: 17, end: 17 },
  { minutes: 95, end: 23 },
  { minutes: 130, end: Number.POSITIVE_INFINITY },
]

/** The finished slices with what they took; the charge itself changed in the first two. */
const withTook = (pages: TaskDetail["pages"]): TaskDetail["pages"] => {
  const paths = demoFiles().map(({ path }) => path)
  return pages?.map((page) => ({
    ...page,
    ...(page.slices && {
      slices: page.slices.map((slice, at) => {
        const took = TOOK[at]
        if (!took || slice.tasks.some(({ done }) => !done)) return slice
        const own = paths.slice(TOOK[at - 1]?.end ?? 0, took.end)
        return { ...slice, ms: took.minutes * MIN, files: at === 1 ? [CHARGE_PATH, ...own] : own }
      }),
    }),
  }))
}

/** `02-implement.md` as far as the build is; whole for null. */
function implementText(build: BuildPoint | null): string {
  const said =
    build === null ? [...BUILDS.first.said, ...BUILDS.third.said, ...SAID_LAST] : build.said
  return buildText("No double charges", {
    slices: SLICES,
    ticked: build?.ticked,
    said,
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
export const BANK_KEY: Need = {
  for: "bank",
  what: "A key for the bank's test system",
  why: "The tests send charges to the bank's test system, where no money moves. Only you can create a key in your bank account.",
  kind: "secret",
  check: "npm run bank:ping -- --test",
  steps: [
    "In the bank's developer portal, open Test system, then create a key that may charge and read charges.",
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

/** The helper the lead has sent out meanwhile. */
export const THIRD_HELPER = "Find every place that closes a payment"

/** How many files a build has written: its list says how far it is. */
export function writtenFiles(task: Pick<TaskDetail, "live">): number {
  const [first] = task.live?.signals?.todo?.items ?? []
  if (first === undefined) return 0
  return first.state === "done" ? BUILDS.third.files : BUILDS.first.files
}

/** The agent's signs of life at a moment: working a few seconds ago, quiet for seven minutes, or gone. */
function signalsAt(moment: Moment, now: number): LiveSignals {
  const quiet = moment === "impl-quiet"
  const gone = moment === "impl-stopped"
  const limited = moment === "impl-limit"
  const first = moment === "impl-first"
  const last = lastSign(moment, now)
  const editing = first ? "editing charge.ts" : "editing attempts.ts"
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
    agents: gone || quiet || limited || first ? [] : [helperOf(THIRD_HELPER, now)],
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
    todo: buildList(SLICES, (first ? BUILDS.first : BUILDS.third).ticked),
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
    const begun = withBuildBegun({ ...task, pages: withTook(task.pages) }, moment)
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
        needs: moment === "impl-need" ? [BANK_KEY] : [],
      },
    }
  },
}
