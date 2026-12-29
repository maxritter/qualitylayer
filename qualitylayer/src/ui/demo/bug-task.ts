// "Exports time out for large accounts" on the Bugfix factory: the reproduction the person confirms, the root
// cause they approve, the fix as it is built, and the proven result. `?state=bug`, `bug-cause`, `bug-fix` and
// `bug-verify` open it at each. The run itself holds the factory's whole definition, so it is read with the
// open task only (`bug-run.ts`).

import { NAMES } from "../../core/docs/names.ts"
import type { ProofRow, StopView } from "../../core/stop/types.ts"
import type { TaskDetail } from "../api.ts"
import { bugPlan } from "./documents.ts"
import type { BugState } from "./items.ts"
import type { DemoPageKey } from "./pages/index.ts"
import { ACCEPTANCE_OUTPUT } from "./pictures.ts"
import { type DemoPoint, demoFacts, demoStopPage, proofRow, stopView } from "./stops.ts"
import { stepPage } from "./task/page.ts"
import { modeOfStage, verifyModeField } from "./verify-mode.ts"

const MIN = 60_000

const output = (name: keyof typeof ACCEPTANCE_OUTPUT) => [
  { file: `records/${ACCEPTANCE_OUTPUT[name]}`, kind: "output" as const },
]

const POINTS: DemoPoint[] = [
  {
    n: 1,
    title: "An export of 120,000 orders downloads completely",
    command: "npm test -- tests/export/large-export.test.ts",
    evidence: output("export"),
  },
  {
    n: 2,
    title: "A small export is as fast as before",
    command: "npm run bench -- export --orders 50",
    evidence: output("exportSmall"),
  },
  {
    n: 3,
    title: "The columns of the file and their order stay the same",
    command: "npm run export:diff -- --accounts 20",
    evidence: output("exportFile"),
  },
]

/** The Bugfix factory's stages, in its order. */
export const BUG_STAGE = {
  bug: "reproduce",
  "bug-cause": "root-cause",
  "bug-fix": "fix",
  "bug-verify": "verify",
} as const satisfies Record<BugState, string>

const TASK_STAGE: Record<BugState, TaskDetail["stage"]> = {
  bug: "plan",
  "bug-cause": "plan",
  "bug-fix": "implement",
  "bug-verify": "verify",
}

const ORDER = Object.keys(BUG_STAGE) as BugState[]

type StopSpec = {
  at: BugState
  gate: string
  ask: string
  page: DemoPageKey
  proof: ProofRow[]
}

const STOPS: Record<"reproduce" | "root-cause" | "verify", StopSpec> = {
  reproduce: {
    at: "bug",
    gate: "repro",
    ask: "Review the reproduction and its red output. No code has changed yet.",
    page: "export-timeout/reproduce",
    proof: [],
  },
  "root-cause": {
    at: "bug-cause",
    gate: "plan",
    ask: "Review the root cause and the fix.",
    page: "export-timeout/root-cause",
    proof: [],
  },
  verify: {
    at: "bug-verify",
    gate: "final",
    ask: "Review the fix, the reproduction before and after, and how it was proven.",
    page: "export-timeout/verify",
    proof: POINTS.map((point) => proofRow(point, "proven")),
  },
}

/** Each stop as far as the task has come: read and decided, open now, or not reached. */
function stopsAt(state: BugState): Record<string, StopView> {
  const now = ORDER.indexOf(state)
  return Object.fromEntries(
    Object.entries(STOPS).map(([stop, { at, gate, ask, page, proof }]) => {
      const reached = now >= ORDER.indexOf(at)
      const facts =
        stop === "verify" && reached ? demoFacts(proof, { checks: { passed: 5, failed: 0 } }) : null
      return [
        stop,
        stopView(stop, {
          gate,
          ask,
          state: !reached ? "none" : at === state ? "open" : "decided",
          ...(reached ? { page: demoStopPage(stop, page), proof, facts } : {}),
        }),
      ]
    }),
  )
}

const gateOf = (state: BugState): TaskDetail["gate"] => {
  const target = state === "bug-cause" ? NAMES.plan : state === "bug-verify" ? "final" : null
  return target === null
    ? null
    : {
        id: `demo-bug-${target}`,
        target,
        targets: [target],
        opened: Date.now() - 4 * MIN,
        decision: "pending",
        settled: false,
      }
}

/** The label and the surface of each stage, as the factory names them. */
const ON_STAGE: Record<BugState, { stageLabel: string; surface: string }> = {
  bug: { stageLabel: "Reproduce", surface: "stage" },
  "bug-cause": { stageLabel: "Root cause", surface: "plan" },
  "bug-fix": { stageLabel: "Fix", surface: "build" },
  "bug-verify": { stageLabel: "Verify & PR", surface: "verify" },
}

const onBugfix = (state: BugState): Partial<TaskDetail> => ({
  factoryId: "ql/bugfix",
  displayName: "Bugfix",
  source: "builtin",
  stageCount: 4,
  isDefaultStandard: false,
  factory: {
    id: "ql/bugfix",
    name: "Bugfix",
    runId: "demo-run-bugfix",
    ...ON_STAGE[state],
  } as TaskDetail["factory"],
})

const ACTION: Record<BugState, TaskDetail["action"]> = {
  bug: "review",
  "bug-cause": "review",
  "bug-fix": null,
  "bug-verify": "final",
}

/** What the bug is at one of its stages, over the task every demo row starts as. */
export function bugAt(base: TaskDetail, state: BugState): TaskDetail {
  const stage = TASK_STAGE[state]
  const planned = state !== "bug"
  const built = state === "bug-verify"
  const busy = state === "bug-fix"
  return {
    ...base,
    ...onBugfix(state),
    stage,
    ...verifyModeField(modeOfStage(stage)),
    action: ACTION[state],
    gate: gateOf(state),
    docs: base.docs.map((doc) => (doc.name === NAMES.plan ? { ...doc, exists: planned } : doc)),
    files: base.files.map((file) =>
      file.name === NAMES.plan ? { ...file, exists: planned } : file,
    ),
    pages: (["plan", "implement", "verify"] as const).map((step) =>
      stepPage(step, step === "plan" && planned ? bugPlan() : null),
    ),
    session: {
      agent: "codex",
      phase: stage,
      state: busy ? "busy" : "waiting",
      heartbeat: Date.now(),
      since: Date.now() - (busy ? 4 : 6) * MIN,
      checkout: "/demo/acme/web",
    },
    events:
      busy || built
        ? [
            {
              event: "stage",
              from: "plan",
              to: "implement",
              ts: Date.now() - (built ? 26 : 5) * MIN,
            },
          ]
        : [],
    answeredQuestions: !planned
      ? []
      : [
          {
            id: "export-size",
            number: 1,
            question: "How large may an export be?",
            choice: "Any size",
            at: Date.now() - 40 * MIN,
            via: "app",
            delivered: true,
          },
        ],
    stops: stopsAt(state),
  }
}

/** The stage after a decision: what approving Reproduce or the root cause starts. */
export const bugAfter = (task: TaskDetail): BugState | null => {
  const at = ORDER.find((state) => task.stops?.[BUG_STAGE[state]]?.state === "open")
  return at === undefined ? null : (ORDER[ORDER.indexOf(at) + 1] ?? null)
}

export function bugStateOf(task: TaskDetail): BugState {
  if (task.stage === "shipped") return "bug-verify"
  return ORDER.find((state) => task.stops?.[BUG_STAGE[state]]?.state === "open") ?? "bug-fix"
}
