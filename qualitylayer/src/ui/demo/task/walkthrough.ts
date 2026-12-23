// The change of the demo task ("Usage-based billing") as the code viewer reads it: the four steps with their
// tasks, what each settled and the files it changed (`diffs.ts`), and the Plan's test as it ran. The same view
// writes the generated sections of 03-verify.md, so the document and the pull request tell one story.
// Illustrative content only.

import { stepsOfPoint } from "../../../core/docs/proof-list.ts"
import { proofOfPlan } from "../../../core/docs/proof-of-plan.ts"
import { laneNameOf } from "../../../core/pages/lanes.ts"
import { lineTotal } from "../../../core/review/line-counts.ts"
import type { AcceptanceAsRun, AcceptanceRow } from "../../../core/review/screen-evidence.ts"
import type {
  WalkFile,
  WalkPoint,
  WalkSlice,
  Walkthrough,
} from "../../../core/review/walkthrough.ts"
import { pagePicture, shownTheme } from "../stop-pages.ts"
import { demoCodeDiff, demoSliceFiles, METER_PATH } from "./diffs.ts"
import { TASK_BASE_DOCUMENTS, TASK_FILES } from "./documents.ts"
import { billingPlan } from "./plan.ts"
import { billingRows } from "./proof.ts"
import { BUILD_DECISIONS, SLICES, tasksOf } from "./story-data.ts"
import { hasCap } from "./told.ts"
import { demoLanes } from "./verify.ts"

/** The agent's *Why the change* and *What a reviewer must know*, as the demo's 03-verify.md has them. */
export const DEMO_WHY =
  "API customers pay for what they use, while seat customers keep the invoices they know."
/** The two things the result page says before the merge. */
export const BEFORE_MERGE = [
  "**No real card was charged.** The tests used Stripe’s test mode. Look at the first real usage invoice before you switch a second account.",
  "**Two minor security points stay open.** The usage download link contains the account number, and the job that rebuilds history can read more logs than it needs.",
]
/** The medium and low findings *Security* lists. */
export const DEMO_SECURITY = [
  "**medium:** the usage export link carries the account id.",
  "**medium:** the replay job reads the logs with a broad bucket role.",
]

/** The meter, whose diff the code opens with. */
export const DEMO_DIFF_FILE = METER_PATH
/** The line of it the person's comment is on. */
export const DEMO_THREAD_LINE = 5

const sum = lineTotal

const slicesOf = (): WalkSlice[] =>
  SLICES.map((step) => {
    const files = demoSliceFiles(step.n)
    return {
      n: step.n,
      title: step.title,
      summary: step.words,
      tasks: tasksOf(step).map((task) => ({ ...task, done: true })),
      decisions: BUILD_DECISIONS.filter((d) => d.step === step.n).map((d) => d.what),
      files,
      additions: sum(files, "additions"),
      deletions: sum(files, "deletions"),
      commits: 1,
      ...(step.dependsOn ? { dependsOn: step.dependsOn } : {}),
      ...(step.dependsReason ? { dependsReason: step.dependsReason } : {}),
      points: step.points,
    }
  })

const pointsOf = (): WalkPoint[] =>
  billingRows("verify").map((row) => ({
    n: row.point,
    outcome: row.title,
    status: "passed",
    proof: "proved on the running program",
    evidence: null,
  }))

const DOCUMENTS_DIR = "docs/plans/usage-based-billing/"
/** A document of the plan folder by its path in the change: its lines, each one added. */
const documentLines = (path: string): string[] | undefined => {
  const text = path.startsWith(DOCUMENTS_DIR)
    ? TASK_BASE_DOCUMENTS[path.slice(DOCUMENTS_DIR.length)]
    : undefined
  return text?.replace(/\n$/, "").split("\n")
}

/** The task's documents, as the plan folder holds them in the change. */
const DEMO_DOCUMENTS: WalkFile[] = [TASK_FILES.plan, TASK_FILES.implement, TASK_FILES.verify].map(
  (name) => ({
    path: `${DOCUMENTS_DIR}${name}`,
    status: "A",
    additions: documentLines(`${DOCUMENTS_DIR}${name}`)?.length ?? 0,
    deletions: 0,
    tasks: [],
  }),
)

/** The Plan's test as the run that passed ran it: a step for each result, with what it left behind. */
function acceptanceAsRun(): AcceptanceAsRun {
  const list = proofOfPlan(billingPlan())
  const rows = billingRows("verify")
  const steps = list.steps.map(
    (step): AcceptanceRow => ({
      ...step,
      evidence: rows.find((row) => row.point === step.n)?.evidence ?? [],
    }),
  )
  return {
    run: "it2",
    mode: "scripted",
    steps,
    points: list.points.map((point) => ({
      n: point.n,
      text: point.text,
      steps: stepsOfPoint(list, point.n).flatMap((s) => steps.find((r) => r.id === s.id) ?? []),
      promised: point.promised,
    })),
  }
}

/**
 * A built screen beside its approved design. `key` names the screen on the Plan's own page the person approved, or a
 * picture stands in for it where the page has no such part; the built picture is the one the result page shows.
 */
const screenOf = (key: string, built: string, verdict: string, width = 1048) => ({
  key,
  width,
  theme: shownTheme(),
  outcome: "captured" as const,
  mode: "scripted" as const,
  run: "it2",
  stale: false,
  artifact: { kind: "html" as const, source: "" },
  built,
  verdict,
})

/** The small change: its Plan's page shows the invoice as it was built. */
async function dateScreens(): Promise<Walkthrough["screens"]> {
  const built = await pagePicture("invoice-dates/verify", "date-page-tokyo", shownTheme())
  const verdict = "The invoice of Sakura Foods says 1 Nov 2026, as the Plan showed it."
  return [{ ...screenOf("date-page-tokyo", built, verdict, 320), image: built }]
}

/** The built screens, whose pictures are read from the result page when somebody opens them. */
export async function demoScreens(small: boolean): Promise<Walkthrough["screens"]> {
  if (small) return dateScreens()
  const page = hasCap() ? "usage-billing/verify" : "usage-billing/verify-serving"
  const built = (shot: string) => pagePicture(page, shot, shownTheme())
  return [
    screenOf(
      "page-plan#account-page",
      await built("account-built"),
      "Both invoices side by side, the reason and the audit log match the design.",
    ),
    screenOf(
      "page-plan#plan-and-limits",
      await built(hasCap() ? "limits-built" : "limits-serving"),
      "The use, the limit and the notice at 80 % match the design.",
    ),
  ]
}

/** Read often, so it is kept: one with the cap on the extra and one without. */
const kept = new Map<boolean, Walkthrough>()

/** The change of the demo task at the person's review. */
export function demoWalkthrough(): Walkthrough {
  const cap = hasCap()
  const known = kept.get(cap)
  if (known !== undefined) return known
  const slices = slicesOf()
  const files = slices.flatMap((s) => s.files)
  const walk: Walkthrough = {
    totals: {
      commits: slices.length,
      files: files.length,
      additions: sum(files, "additions"),
      deletions: sum(files, "deletions"),
      slices: slices.length,
      tasks: slices.reduce((n, s) => n + s.tasks.length, 0),
    },
    counted: true,
    screens: [],
    acceptance: acceptanceAsRun(),
    why: { sentence: DEMO_WHY },
    changed: [
      "A request is counted once at the gateway, then billed from the ledger.",
      "",
      "```mermaid",
      "flowchart LR",
      "  A[Gateway counts the request] --> B[Ledger adds a usage line]",
      "  B --> C[Invoice shows seats and usage]",
      "  B --> D[Finance previews both totals]",
      "```",
      "",
      "Seat invoices are unchanged; a retry never adds a second line.",
      "",
      "```mermaid",
      "sequenceDiagram",
      "  Gateway->>Ledger: request id",
      "  Ledger-->>Gateway: counted once",
      "  Ledger->>Invoice: usage line",
      "```",
    ].join("\n"),
    points: pointsOf(),
    slices,
    planDecisions: [],
    decided: [],
    fixes: [],
    // The task's own documents in the diff: the workspace lists them only on request.
    documents: DEMO_DOCUMENTS,
    notDoing: {
      plan: [
        "Usage in the customer's own currency. A later task decides it.",
        "Alerts by text message.",
      ],
      otherFiles: ["apps/web/src/pages/pricing.tsx", "CHANGELOG.md"],
      otherCommits: ["f653125"],
    },
    checked: {
      lanes: demoLanes("yours").map((l) => ({
        id: l.id,
        name: laneNameOf(l.id),
        who: l.who,
        state: l.state,
        result: l.result,
      })),
    },
    ship: {
      branch: "feat/usage-billing",
      base: "main",
      pr: null,
      shipped: false,
    },
    columns: [
      [{ n: 1, after: null }],
      [
        { n: 2, after: 1 },
        { n: 3, after: 1 },
      ],
      [{ n: 4, after: 3 }],
    ],
    rounds: [
      {
        n: 1,
        revision: "demo-r1",
        files: [
          METER_PATH,
          "services/invoicing/src/proration.ts",
          "tests/invoicing/proration.test.ts",
          "services/billing/src/pricing.ts",
        ],
      },
      { n: 2, revision: "demo-r2", files: [] },
    ],
  }
  kept.set(cap, walk)
  return walk
}

/**
 * The demo's diff of one file: the code each slice wrote (`diffs.ts`) or a document of the plan
 * folder, added whole. A path outside the change has a diff without lines.
 */
export function demoFileDiff(path: string): string {
  const code = demoCodeDiff(path)
  if (code !== undefined) return code
  const head = `diff --git a/${path} b/${path}`
  const lines = documentLines(path)
  if (lines === undefined) return [head, `--- a/${path}`, `+++ b/${path}`, ""].join("\n")
  return [
    head,
    "new file mode 100644",
    "--- /dev/null",
    `+++ b/${path}`,
    `@@ -0,0 +1,${lines.length} @@`,
    ...lines.map((line) => `+${line}`),
    "",
  ].join("\n")
}
