// The demo's scheduled factory that acts by itself (`runs: background`): every hour it looks after the
// open pull requests of acme's payments. Its file, what the engine reads from it, its trigger here and
// the runs it made.

import type { AutomationState, RoundTerms } from "../../core/factory-runtime/round-terms.ts"
import { triggerRows } from "../../core/factory-runtime/trigger-rows.ts"
import type {
  FactoryDiscoveryEntry,
  FactorySpec,
  FactoryStageDef,
  FactoryStageUsage,
  ResolvedFactoryRun,
} from "../../factory-contracts.ts"
import type { DemoFactoryCatalog } from "./factory-catalog.ts"

const ID = "pr-rounds"
const CRON = "13 * * * *"
export const ROUNDS_PROJECT = "pay"

const YAML = String.raw`schemaVersion: "0.2.0"
name: Pull request rounds
description: "Every hour: fix and answer my pull requests, review the ones that wait for me."
repositories: []
workerDefaults: { model: ql/role }
x-qualitylayer:
  profile: 1
  kind: review
  runs: background
  timezone: Europe/Berlin
  triggers:
    minPlanLeftPercent: 20
    repositories: [acme/payments, acme/payments-web]
    prPolicy:
      ownPrs: { push: auto, reply: auto, merge: when-approved }
      teammatePrs: { review: auto, approve: auto }
    commands:
      ticket: "scripts/ticket {1} {2}"
      sonar: "scripts/sonar --pull-request {1}"
    read: [~/.bun, ~/.cargo]
  checks:
    suites:
      mine-done:
        label: Nothing of mine is open
        steps: [{ id: open, run: "scripts/open-prs --check", required: true }]
blueprint:
  worker: lead
  start: { to: mine }
  stages:
    mine:
      displayName: My pull requests
      worker: lead
      prompt: { file: stages/mine.md }
      inputs: Your pull requests with a red check, a comment or an approval.
      outputs: Each one fixed and answered, or merged, and what is left.
      to: reviews
      x-qualitylayer:
        surface: stage
        icon: git-pull-request
        suite: mine-done
        guardrails: { maxAttempts: 2, maxMinutes: 30, onExceed: skip }
        work: >-
          gh pr list --author @me --json number,headRefOid,reviewDecision,statusCheckRollup,comments --jq
          '.[] | select(any(.statusCheckRollup[]; .conclusion == "FAILURE") or .reviewDecision == "CHANGES_REQUESTED"
          or .reviewDecision == "APPROVED" or .comments[-1].viewerDidAuthor == false)
          | "#\(.number) \(.headRefOid[:8]) \(.reviewDecision) \(.comments[-1].id)"'
    reviews:
      displayName: Reviews that wait for me
      worker: lead
      prompt: { file: stages/reviews.md }
      inputs: Pull requests of others that ask for your review.
      outputs: A review on each, and an approval where nothing is wrong.
      to: end
      x-qualitylayer:
        surface: stage
        icon: scan-search
        work: gh pr list --search "review-requested:@me draft:false" --json number,headRefOid --jq '.[] | "#\(.number) \(.headRefOid[:8])"'
`

const AUTOMATION = `---
displayName: Every hour
enabled: true
stage: mine
triggers:
  - { provider: schedule, event: cron_fired, schedule: { name: hourly, cron: "13 * * * *" } }
  - { provider: schedule, event: cron_fired, schedule: { name: friday, cron: "0 15 * * 5" } }
  - { provider: github, event: pull_request.checks_failed }
x-qualitylayer: { enabledLocally: false, missed: coalesce, overlap: skip }
---

At minute 13 of every hour, before the weekend, and when a check fails. When nothing is new, no agent starts.
`

const TEAM = `---
displayName: The team asks
enabled: true
stage: mine
triggers:
  - { provider: github, event: issue.labeled, filter: { labels: [agent] } }
  - { provider: github, event: push, filter: { branches: [main] } }
x-qualitylayer: { enabledLocally: false, from: [dana-k, kit-lowe] }
---

When dana-k or kit-lowe label an issue or change main.
`

const file = (content: string) => ({ content, sha256: "" })

const MY_WORK = String.raw`gh pr list --author @me --json number,headRefOid,reviewDecision,statusCheckRollup,comments --jq '.[] | select(any(.statusCheckRollup[]; .conclusion == "FAILURE") or .reviewDecision == "CHANGES_REQUESTED" or .reviewDecision == "APPROVED" or .comments[-1].viewerDidAuthor == false) | "#\(.number) \(.headRefOid[:8]) \(.reviewDecision) \(.comments[-1].id)"'`
const REVIEW_WORK = String.raw`gh pr list --search "review-requested:@me draft:false" --json number,headRefOid --jq '.[] | "#\(.number) \(.headRefOid[:8])"'`
const STILL_OPEN = "scripts/open-prs --check"
const OWN_COMMANDS = { ticket: "scripts/ticket {1} {2}", sonar: "scripts/sonar --pull-request {1}" }
const REPOSITORIES = ["acme/payments", "acme/payments-web"]
const READ = ["~/.bun", "~/.cargo"]

const stage = (
  own: Pick<FactoryStageDef, "id" | "displayName" | "inputs" | "outputs" | "icon" | "to" | "work"> &
    Partial<FactoryStageDef>,
  startLine: number,
  endLine: number,
): FactoryStageDef => ({
  worker: "lead",
  promptFile: `stages/${own.id}.md`,
  gates: {},
  gateOrder: [],
  surface: "stage",
  stepProjection: "implement",
  runner: "ql/local-cli",
  session: { start: "inherit", writes: "none" },
  loop: { maxRounds: null, onBlocked: "handback" },
  memory: "auto",
  span: { file: "factory.yaml", startLine, endLine },
  ...own,
})

const STAGES = {
  mine: stage(
    {
      id: "mine",
      displayName: "My pull requests",
      icon: "git-pull-request",
      inputs: "Your pull requests with a red check, a comment or an approval.",
      outputs: "Each one fixed and answered, or merged, and what is left.",
      to: [{ stage: "reviews" }],
      work: MY_WORK,
      suite: "mine-done",
      guardrails: { maxAttempts: 2, maxMinutes: 30, onExceed: "skip" },
    },
    32,
    47,
  ),
  reviews: stage(
    {
      id: "reviews",
      displayName: "Reviews that wait for me",
      icon: "scan-search",
      inputs: "Pull requests of others that ask for your review.",
      outputs: "A review on each, and an approval where nothing is wrong.",
      to: [{ stage: "end" }],
      work: REVIEW_WORK,
    },
    49,
    58,
  ),
}

const POLICY = {
  dispatchMode: "task",
  repositories: REPOSITORIES,
  minPlanLeftPercent: 20,
  prPolicy: {
    ownPrs: { push: "auto", reply: "auto", merge: "when-approved" },
    teammatePrs: { review: "auto", approve: "auto" },
  },
  commands: OWN_COMMANDS,
  read: READ,
  enabledInDefinition: true,
  target: { kind: "stage", stage: "mine" },
  missed: "coalesce",
  overlap: "skip",
} as const

const SPEC: FactorySpec = {
  id: ID,
  schemaVersion: "0.2.0",
  profile: 1,
  name: "Pull request rounds",
  description: "Every hour: fix and answer my pull requests, review the ones that wait for me.",
  builtIn: false,
  relDir: `.qualitylayer/factories/${ID}`,
  kind: "review",
  background: true,
  taskTypes: ["feature", "bugfix"],
  repositories: [],
  parameters: {},
  suites: {
    "mine-done": {
      id: "mine-done",
      label: "Nothing of mine is open",
      steps: [
        {
          id: "open",
          kind: "custom",
          run: STILL_OPEN,
          cwd: ".",
          required: true,
          timeoutSeconds: 120,
          onUnavailable: "warn",
          onFail: "loop-to-implement",
          span: { file: "factory.yaml", startLine: 26, endLine: 26 },
        },
      ],
    },
  },
  reviews: {},
  blueprint: {
    foreman: "lead",
    start: [{ stage: "mine" }],
    stages: STAGES,
    stageOrder: ["mine", "reviews"],
  },
  workers: {
    lead: {
      id: "lead",
      workerRole: "foreman",
      uses: "ql/builder",
      allowOverride: true,
      readOnly: false,
      instructionsFile: "workers/lead/worker.md",
    },
  },
  dispatchMode: "task",
  timezone: "Europe/Berlin",
  automations: {
    hourly: {
      ...POLICY,
      id: "hourly",
      triggers: [
        { provider: "schedule", event: "cron_fired", schedule: { name: "hourly", cron: CRON } },
        {
          provider: "schedule",
          event: "cron_fired",
          schedule: { name: "friday", cron: "0 15 * * 5" },
        },
        { provider: "github", event: "pull_request.checks_failed" },
      ],
      automationFile: "automations/hourly/automation.md",
    },
    team: {
      ...POLICY,
      id: "team",
      triggers: [
        { provider: "github", event: "issue.labeled", filter: { labels: ["agent"] } },
        { provider: "github", event: "push", filter: { branches: ["main"] } },
      ],
      from: ["dana-k", "kit-lowe"],
      automationFile: "automations/team/automation.md",
    },
  },
  components: {},
  preservedFiles: [],
  diagnostics: [],
  valid: true,
}

export const ROUNDS_FACTORY: DemoFactoryCatalog["factories"][string] = {
  spec: SPEC,
  treeDigest: "sha256:demo-pr-rounds",
  files: {
    "automations/hourly/automation.md": file(AUTOMATION),
    "automations/team/automation.md": file(TEAM),
    "factory.yaml": file(YAML),
    "stages/mine.md": file(
      "Go through each open pull request. Fix what is red, answer every comment, merge what is approved and green. Report one line for each.\n",
    ),
    "stages/reviews.md": file(
      "Read each change in full. Comment on the line where something is wrong; approve when nothing is.\n",
    ),
    "workers/lead/worker.md": file(
      "---\nworkerRole: foreman\ndescription: Looks after pull requests.\nx-qualitylayer: { uses: ql/builder }\n---\n\nKeep to the pull requests you are given.\n",
    ),
  },
}

export const ROUNDS_ENTRY: FactoryDiscoveryEntry = {
  id: ID,
  name: SPEC.name,
  description: SPEC.description ?? "",
  builtIn: false,
  contentDigest: "demo-pr-rounds",
  kind: "review",
  background: true,
  taskTypes: SPEC.taskTypes,
  relDir: SPEC.relDir,
  valid: true,
  errorCount: 0,
  warningCount: 0,
  stageCount: 2,
  stages: Object.values(STAGES).map(({ id, displayName, icon, surface }) => ({
    id,
    displayName,
    icon,
    surface,
  })),
  triggerSummary: `Automation (${CRON})`,
  gitShareState: "committed",
}

const COPY = { head: "4f1c9ae27b30", edited: false, at: Date.now() - 6 * 24 * 3_600_000 }

const TERMS: RoundTerms = {
  when: [],
  repositories: REPOSITORIES,
  own: ["push fixes", "reply", "merge once someone else approved and every check is green"],
  others: ["review", "approve"],
  moves: 20,
  commands: [MY_WORK, REVIEW_WORK, STILL_OPEN, ...Object.values(OWN_COMMANDS)],
  runs: 20,
  frozen: COPY,
  read: READ,
  agents: ["claude-code"],
}

const HOUR = 3_600_000
const NOW = Date.now()

/** The person the demo's `gh` is signed in as. */
const ME = "mara-acme"

/** A trigger with its schedules and events, as its factory and its switch stand. */
export function withDemoTimes(state: AutomationState, spec: FactorySpec): AutomationState {
  const { timezone = "UTC", automations } = spec
  const { automationId, enabledLocally: enabled } = state
  const def = automations[automationId]
  const triggers = def ? triggerRows(def, { timezone, now: Date.now(), enabled, login: ME }) : []
  const times = triggers.flatMap(({ nextRunAt }) => nextRunAt ?? [])
  return {
    ...state,
    nextRunAt: times.length > 0 ? Math.min(...times) : null,
    timezone,
    triggers,
  }
}

export const roundsTriggers = (checkoutId: string): AutomationState[] =>
  Object.keys(SPEC.automations).map((automationId) => ({
    ref: { projectId: ROUNDS_PROJECT, checkoutId, factoryId: ID },
    automationId,
    enabledLocally: automationId === "hourly",
    nextRunAt: null,
    timezone: "UTC",
    triggers: [],
    consentedDefinitionDigest: "demo",
    consentStale: false,
    hostRunning: true,
    lastTickAt: NOW - 14 * 60_000,
    lastOutcome: "no-op",
    noOpCountSinceLastDispatch: 1,
    missedTicksCoalesced: 0,
    expiredSlotsSkipped: 0,
    round: TERMS,
  }))

const used = (seconds: number, fresh: number, cached: number, output: number) => ({
  ms: seconds * 1000,
  tokens: fresh + cached + output,
  cached,
  output,
})
const NOTHING: FactoryStageUsage = { ms: 0, tokens: 0, cached: 0 }

/** Its finished runs: [hours ago, the stages with something new, what each stage used]. */
const RUNS: readonly (readonly [number, string, FactoryStageUsage, FactoryStageUsage])[] = [
  [
    1,
    "My pull requests, Reviews that wait for me",
    used(148, 21_400, 312_000, 4_100),
    used(96, 18_900, 164_000, 2_300),
  ],
  [4, "My pull requests", used(64, 9_200, 85_000, 1_300), NOTHING],
  [5, "Reviews that wait for me", NOTHING, used(121, 24_600, 208_000, 3_200)],
]

export const roundsRuns = (checkoutId: string, projectName: string): ResolvedFactoryRun[] =>
  RUNS.map(([hours, title, mine, reviews]) => {
    const endedAt = NOW - hours * HOUR + 4 * 60_000
    const stageUsage = { mine, reviews }
    return {
      runId: `demo-run-round-${hours}`,
      projectId: ROUNDS_PROJECT,
      projectName,
      factoryId: ID,
      factoryName: SPEC.name,
      status: "completed",
      taskId: null,
      title,
      stage: "end",
      checkoutId,
      executingStageId: null,
      executingAttemptId: null,
      createdAt: endedAt - mine.ms - reviews.ms,
      updatedAt: endedAt,
      trigger: {
        kind: "automation",
        automationId: "hourly",
        eventKey: "hourly",
        coalescedCount: 0,
        commandsFrom: COPY,
      },
      returnBudgetsUsed: {},
      attempts: Object.entries(stageUsage).map(([stageId, { ms }]) => ({
        stageId,
        durationMs: ms,
        gates: [],
        resolvedAgent: ms > 0 ? "claude-code" : null,
        telemetry: { checkOutcomes: {} },
      })),
      stageUsage,
      usage: {
        ms: mine.ms + reviews.ms,
        tokens: mine.tokens + reviews.tokens,
        cached: mine.cached + reviews.cached,
      },
    } as unknown as ResolvedFactoryRun
  })
