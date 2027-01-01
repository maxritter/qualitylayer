// The demo's factory runs: its own tasks, acme's finished deliveries and the hourly watcher's report.

import type { AutomationState } from "../../core/factory-runtime/round-terms.ts"
import type { AutomationRun, ResolvedFactoryRun } from "../../factory-contracts.ts"
import type { TaskDetail } from "../api.ts"
import { checkoutOf, notFound, repoFactory, standardSpec } from "./factory-catalog.ts"
import { beforeTask } from "./factory-typed.ts"
import { PROJECTS } from "./fixtures.ts"
import { DEMO_TASK_ID, REPORT_RUN } from "./identity.ts"
import { roundsRuns, roundsTriggers } from "./pr-rounds.ts"
import { taskInRuns } from "./run-tasks.ts"

const NOW = Date.now()

function runStatus(task: TaskDetail): ResolvedFactoryRun["status"] {
  if (task.stage === "shipped") return "completed"
  if (task.stage === "abandoned") return "cancelled"
  return task.action === null ? "running" : "waiting-human"
}

/** One of the demo's tasks as the run of its factory; none once the task is deleted. */
function demoRun(
  runId: string,
  taskId: string,
  ago: { started: number; updated: number },
  spec = standardSpec(),
): ResolvedFactoryRun[] {
  const task = taskInRuns(taskId)
  if (!task) return []
  const status = runStatus(task)
  const over = status === "completed" || status === "cancelled"
  const stage = over ? "verify" : task.stage
  return [
    {
      runId,
      projectId: task.project,
      projectName: task.projectName,
      factoryId: spec.id,
      factoryName: spec.name,
      status,
      waitingOnHuman: status === "waiting-human",
      taskId,
      taskSlug: taskId.split("~").pop() ?? taskId,
      title: task.title,
      stage,
      checkoutId: checkoutOf(task.project),
      revision: 6,
      executingStageId: over ? null : stage,
      executingAttemptId: over ? null : `att-${stage}`,
      createdAt: NOW - ago.started * 60_000,
      updatedAt: NOW - ago.updated * 60_000,
      trigger: { kind: "manual", by: "app" },
      attempts: [],
      bindings: {},
      pinnedSpec: spec,
    } as unknown as ResolvedFactoryRun,
  ]
}

/** Finished tasks on acme's own delivery factory: [title, days ago, minutes and thousand tokens per stage]. */
const DELIVERED: readonly (readonly [string, number, readonly (readonly [number, number])[]])[] = [
  [
    "Export invoices as CSV",
    2,
    [
      [9, 410],
      [31, 2_900],
      [5, 380],
      [4, 0],
      [11, 920],
      [8, 540],
    ],
  ],
  [
    "Search customers by VAT ID",
    4,
    [
      [7, 350],
      [22, 2_100],
      [4, 290],
      [3, 0],
      [9, 780],
      [6, 430],
    ],
  ],
  [
    "Seat limit in the admin API",
    8,
    [
      [12, 520],
      [44, 3_800],
      [6, 450],
      [5, 0],
      [14, 1_150],
      [9, 610],
    ],
  ],
]

/** What went wrong on the way in the export: its checks and then its code review sent it back once. */
const SENT_BACK: Readonly<Record<string, object>> = {
  checks: {
    stepId: "project-checks",
    point: "suite",
    outcome: "failed",
    summary: "pnpm test: exit 1",
    reason: "tests/export/dates.test.ts:18: Dates in the invoice export\n3 failed, 211 passed",
    findings: [],
  },
  reviews: {
    stepId: "code",
    point: "review",
    outcome: "failed",
    summary: "1 finding",
    findings: [
      {
        message: "An error in the middle leaves half a file.",
        file: "src/export/invoices.ts",
        startLine: 42,
        severity: "high",
      },
    ],
  },
}

/** The stages in the order they ran; a stage that failed sends the work to Implement and on again. */
function visited(order: readonly string[], failing: readonly string[]): [string, boolean][] {
  const ran: [string, boolean][] = []
  let from = 0
  for (const stage of failing) {
    ran.push(...order.slice(from, order.indexOf(stage)).map((id): [string, boolean] => [id, false]))
    ran.push([stage, true])
    from = order.indexOf("implement")
  }
  return [...ran, ...order.slice(from).map((id): [string, boolean] => [id, false])]
}

function deliveredRun(
  [title, days, stages]: (typeof DELIVERED)[number],
  index: number,
): ResolvedFactoryRun {
  const spec = repoFactory("platform", "acme-delivery")?.spec ?? notFound("acme-delivery")
  const endedAt = NOW - days * 86_400_000
  const order = spec.blueprint.stageOrder
  const ran = visited(order, index === 0 ? ["checks", "reviews"] : [])
  // A stage's time is shared by its rounds, so the run still takes what its stages do.
  const attempts = ran.map(([stageId, failed], at) => {
    const rounds = ran.filter(([id]) => id === stageId).length
    const ms = ((stages[order.indexOf(stageId)]?.[0] ?? 0) * 60_000) / rounds
    const ended = endedAt - (ran.length - 1 - at) * 60_000
    return {
      attemptId: `delivered-${index}-${at}`,
      stageId,
      stageLabel: spec.blueprint.stages[stageId]?.displayName ?? stageId,
      status: failed ? "failed" : "passed",
      startedAt: ended - ms,
      endedAt: ended,
      durationMs: ms,
      resolvedAgent: stageId === "checks" ? null : stageId === "reviews" ? "codex" : "claude-code",
      gates:
        stageId === "verify"
          ? [{ gateId: "final", state: "approved", decidedAt: ended, decidedBy: "app" }]
          : [],
      telemetry: { checkOutcomes: {} },
      ...(failed
        ? {
            checkRecords: [SENT_BACK[stageId]],
            transitionTaken: {
              to: "implement",
              fact: stageId === "checks" ? "suite.failed" : "reviews.blocking",
            },
          }
        : {}),
    }
  })
  return {
    runId: `demo-run-delivered-${index}`,
    projectId: "platform",
    projectName: PROJECTS.find((p) => p.id === "platform")?.name ?? "platform",
    factoryId: spec.id,
    factoryName: spec.name,
    status: "completed",
    taskId: null,
    title,
    stage: "end",
    checkoutId: checkoutOf("platform"),
    executingStageId: null,
    executingAttemptId: null,
    createdAt: endedAt - 3 * 3_600_000,
    updatedAt: endedAt,
    trigger: { kind: "manual", by: "app" },
    attempts,
    stageUsage: Object.fromEntries(
      order.map((stageId, at) => [
        stageId,
        { ms: (stages[at]?.[0] ?? 0) * 60_000, tokens: (stages[at]?.[1] ?? 0) * 1_000, cached: 0 },
      ]),
    ),
  } as unknown as ResolvedFactoryRun
}

/** The hourly watcher's last report. */
const REPORTS: readonly AutomationRun[] = [
  {
    projectId: "pay",
    checkoutId: checkoutOf("pay"),
    factoryId: "pr-watcher",
    dispatchMode: "run-log",
    runId: REPORT_RUN,
    automationId: "open-pull-requests",
    createdAt: NOW - 14 * 60_000,
    updatedAt: NOW - 12 * 60_000,
    status: "completed",
    title:
      "One of your three pull requests needs you: Anna asked a question on the webhook retries.",
    hasPage: true,
    prs: [
      report(417, "passed", "REVIEW_REQUIRED", ["comments"]),
      report(419, "pending", "REVIEW_REQUIRED", ["opened"]),
      report(414, "passed", "REVIEW_REQUIRED", []),
    ],
    escalations: [],
    denied: [],
  },
]

function report(number: number, build: string, approval: string, changes: readonly string[]) {
  return {
    repository: "acme/payments",
    number,
    headSha: `demo${number}`,
    build,
    approval,
    changes,
    own: true,
  }
}

const reportRun = (automationRun: AutomationRun): ResolvedFactoryRun =>
  ({
    runId: automationRun.runId,
    projectId: "pay",
    projectName: PROJECTS.find((p) => p.id === "pay")?.name ?? "pay",
    factoryId: "pr-watcher",
    factoryName: "pr-watcher",
    status: automationRun.status,
    taskSlug: null,
    title: automationRun.title,
    checkoutId: automationRun.checkoutId,
    executingStageId: null,
    executingAttemptId: null,
    createdAt: automationRun.createdAt,
    updatedAt: automationRun.updatedAt,
    trigger: {
      kind: "automation",
      automationId: automationRun.automationId,
      eventKey: "hourly",
      coalescedCount: 0,
    },
    returnBudgetsUsed: {},
    attempts: [],
    automationRun,
  }) as unknown as ResolvedFactoryRun

export const demoRuns = (): readonly ResolvedFactoryRun[] => [
  ...REPORTS.map(reportRun),
  ...roundsRuns(checkoutOf("pay"), PROJECTS.find((p) => p.id === "pay")?.name ?? "pay"),
  ...DELIVERED.map((run, index) => deliveredRun(run, index)),
  ...(beforeTask()
    ? []
    : demoRun(
        "demo-run-payments",
        DEMO_TASK_ID,
        { started: 36, updated: 2 },
        repoFactory("platform", "payments")?.spec,
      )),
  ...demoRun("demo-run-export", "export", { started: 48, updated: 4 }),
  ...demoRun("demo-run-webhook", "webhook", { started: 22, updated: 1 }),
]

/** The triggers as this session left their switches. */
let automations: readonly AutomationState[] = [
  ...roundsTriggers(checkoutOf("pay")),
  {
    ref: { projectId: "pay", checkoutId: checkoutOf("pay"), factoryId: "pr-watcher" },
    automationId: "open-pull-requests",
    enabledLocally: true,
    consentedDefinitionDigest: "demo",
    consentStale: false,
    hostRunning: true,
    nextRunAt: null,
    timezone: "UTC",
    triggers: [],
    lastTickAt: NOW - 14 * 60_000,
    lastOutcome: "dispatched",
    latestRun: REPORTS[0],
    noOpCountSinceLastDispatch: 0,
    missedTicksCoalesced: 0,
    expiredSlotsSkipped: 0,
  },
]

export const demoAutomations = (factoryId: string): readonly AutomationState[] =>
  automations.filter(({ ref }) => ref.factoryId === factoryId)

const isOf = (factoryId: string, id: string) => (each: AutomationState) =>
  each.ref.factoryId === factoryId && each.automationId === id

export const demoAutomation = (factoryId: string, automationId: string): AutomationState =>
  automations.find(isOf(factoryId, automationId)) ?? notFound(`Automation "${automationId}"`)

export function switchDemoAutomation(
  factoryId: string,
  automationId: string,
  enabledLocally: boolean,
): AutomationState {
  const own = isOf(factoryId, automationId)
  automations = automations.map((each) => (own(each) ? { ...each, enabledLocally } : each))
  return demoAutomation(factoryId, automationId)
}
