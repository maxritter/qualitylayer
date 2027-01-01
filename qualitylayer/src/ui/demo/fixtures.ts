import type { NativeAgent } from "../../core/agents/ids.ts"
import { NAMES, STEPS, taskFiles } from "../../core/docs/names.ts"
import { FLOW_STEPS } from "../../core/flow.ts"
import type { PullRequestLife } from "../../core/ship/pr-words.ts"
import type { DocSections } from "../../server/doc-sections-split.ts"
import type { Project, TaskDetail } from "../api.ts"
import { bugAt } from "./bug-task.ts"
import { PR_DESCRIPTION, storyDocuments, writtenSteps } from "./documents.ts"
import { NO_FACTORY, ON_STANDARD } from "./identity.ts"
import {
  BANK_TASK,
  BUG_STATES,
  BUG_TASK,
  type DemoVariant,
  LONG_TASK,
  SMALL_TASK,
} from "./items.ts"
import { ME } from "./person.ts"
import { resultOf } from "./result.ts"
import { OLDER_WORK, shippedOn } from "./shipped-work.ts"
import { agreementText } from "./step-text.ts"
import { implementStart } from "./task/base.ts"
import { demoTask, taskSections } from "./task/index.ts"
import { stepPage } from "./task/page.ts"
import { modeOfStage, verifyModeField } from "./verify-mode.ts"

export const PROJECTS: Project[] = [
  { id: "pay", name: "acme/payments", paths: ["/demo/acme/payments"], lastSeen: 0 },
  { id: "web", name: "acme/web", paths: ["/demo/acme/web"], lastSeen: 0 },
  { id: "cli", name: "tools/cli", paths: ["/demo/tools/cli"], lastSeen: 0 },
  { id: "platform", name: "acme/platform", paths: ["/demo/acme/platform"], lastSeen: 0 },
]

/** `?state=long`: a registered project whose name and folder are far longer than any list has room for. */
export const LONG_PROJECT: Project = {
  id: "monorepo",
  name: "enterprise-billing-and-invoicing-platform-monorepo",
  paths: ["/demo/enterprise/billing-and-invoicing-platform-monorepo/packages/services"],
  lastSeen: 0,
}

/** Who builds a demo task when nobody chose otherwise: no helpers, no reviewers beside the Plan's second opinion. */
const flowOf = (id: string): NonNullable<TaskDetail["flow"]> => ({
  planReview: id === "sso",
  changeSecondOpinion: false,
})

function task(id: string, title: string, patch: Partial<TaskDetail>): TaskDetail {
  const stage = patch.stage ?? "plan"
  const type = patch.type === "bugfix" ? "bugfix" : "feature"
  const time = Date.now()
  const project = patch.project ?? "pay"
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
  const projectName = [...PROJECTS, LONG_PROJECT].find((p) => p.id === project)?.name ?? project
  // The step documents the task has, written up to the step it has reached.
  const written = new Set<string>(writtenSteps(id))
  const texts = storyDocuments(id)
  const files = taskFiles(projectName, slug, type, (role) => written.has(role))
  const planned = stage === "implement" || stage === "verify" || stage === "shipped"
  const shipped = patch.closing?.shipped
  return {
    ...ON_STANDARD,
    id,
    title,
    project,
    projectName,
    slug,
    type,
    files,
    answers: "app",
    overrides: [],
    stage,
    ...verifyModeField(modeOfStage(stage)),
    iterations: 0,
    // A shipped task began before the day it shipped.
    created: (shipped ? Date.parse(shipped) : time) - 2 * 3600_000,
    dir: `/demo/${project}/docs/plans/${slug}`,
    archived: false,
    branch: "main",
    gate: null,
    session: {
      agent: "claude-code",
      phase: stage,
      state: "waiting",
      heartbeat: time,
      since: time - 4 * 60_000,
      checkout: "/demo/acme/payments",
    },
    helpers: [],
    action: null,
    waitingSince: null,
    closing: null,
    flow: planned ? flowOf(id) : null,
    implementStart: planned ? implementStart(slug) : null,
    docs: FLOW_STEPS.map((step) => ({
      name: NAMES[step.id],
      label: step.label,
      exists: written.has(step.id),
      status: stage === "plan" && step.id === "plan" && written.has("plan") ? "review" : "",
      approved: false,
    })),
    pages: STEPS.map((step) => stepPage(step, texts[NAMES[step]] ?? null)),
    comments: [],
    events: [],
    prDescription: null,
    showMe: [],
    evidence: [],
    pr: null,
    me: ME,
    ...patch,
  }
}

/** The build began so many minutes ago. */
const building = (minutes: number): Pick<TaskDetail, "events"> => ({
  events: [{ event: "stage", from: "plan", to: "implement", ts: Date.now() - minutes * 60_000 }],
})

/** A gate on a step's file, or the final one. */
const gate = (target: string, targets?: string[]) => ({
  id: `demo-${target}`,
  target,
  targets: targets ?? [target],
  opened: Date.now() - 4 * 60_000,
  decision: "pending",
  settled: false,
})

/**
 * The tasks `?state=` adds to the list: the export bug on the Bugfix factory at one of its stages, and a
 * change handed back as too small for a plan. Neither is there unless the address asks for it.
 */
function extraTasks(variant: DemoVariant): TaskDetail[] {
  const bug = BUG_STATES.find((state) => state === variant.state)
  if (bug !== undefined)
    return [
      bugAt(
        task(BUG_TASK, "Exports time out for large accounts", {
          project: "web",
          type: "bugfix",
          branch: "fix/export-timeout",
        }),
        bug,
      ),
    ]
  if (variant.state === "long") {
    return [
      {
        ...task(
          LONG_TASK,
          "Migrate the invoicing and proration services to the usage metering gateway without downtime for enterprise customers",
          {
            project: LONG_PROJECT.id,
            stage: "implement",
            ...building(12),
            session: {
              agent: "claude-code",
              phase: "implement",
              state: "busy",
              heartbeat: Date.now(),
              since: Date.now() - 12 * 60_000,
              checkout: LONG_PROJECT.paths[0] ?? "",
            },
          },
        ),
        id: LONG_TASK,
      },
    ]
  }
  if (variant.state === "small") {
    return [
      {
        ...task(SMALL_TASK, "Rename a doc heading", {
          project: "platform",
          stage: "plan",
          session: null,
          docs: [],
          handedBack: {
            reason:
              "One heading in one file: a plain request to your agent is faster and cheaper than a plan.",
            prompt:
              'In docs/docusaurus/docs/app.md, rename the heading "Links" to "Opening links" and update the two anchors that point to it.',
            words: "Rename the heading 'Links' to 'Opening links' in docs/app.md",
          },
        }),
        id: SMALL_TASK,
      },
    ]
  }
  return []
}

/** A pull request as the server's `pull-request.json` holds it, with what a case changes. */
const pullRequest = (change: Partial<PullRequestLife>): PullRequestLife => ({
  url: "https://github.com/acme/payments/pull/411",
  number: 411,
  state: "open",
  head: "9f3c1a7",
  base: "main",
  branch: "audit-log-filters",
  checks: [
    { name: "test", result: "passed", detail: "passed" },
    { name: "lint", result: "passed", detail: "passed" },
  ],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: { commits: 3, files: 6, additions: 212, deletions: 57 },
  readAt: Date.now() - 4 * 60_000,
  followed: true,
  waiting: {
    threads: 0,
    threadIds: [],
    failing: 0,
    changes: false,
    fixReady: false,
    left: false,
    since: null,
  },
  ...change,
})

/** The audit task's pull request: merged two days ago, both checks green. */
const AUDIT_PULL_REQUEST = pullRequest({
  state: "merged",
  readAt: Date.now() - 2 * 86_400_000,
})

/** Shipped a few minutes ago, its pull request open with the checks still running. */
const PREVIEWS_PULL_REQUEST = pullRequest({
  url: "https://github.com/acme/payments/pull/419",
  number: 419,
  branch: "cache-invoice-previews",
  checks: [
    { name: "test", result: "running", detail: "in progress" },
    { name: "lint", result: "passed", detail: "passed" },
  ],
})

/** Shipped yesterday, its pull request open with a failing check the person left for now. */
const HEADER_PULL_REQUEST = pullRequest({
  url: "https://github.com/acme/web/pull/428",
  number: 428,
  branch: "retry-after-header",
  checks: [
    { name: "test", result: "failed", detail: "failed" },
    { name: "lint", result: "passed", detail: "passed" },
  ],
  waiting: {
    threads: 0,
    threadIds: [],
    failing: 0,
    changes: false,
    fixReady: false,
    left: true,
    since: null,
  },
})

/** Tasks whose agent has gone quiet: the demo never gives their session a fresh heartbeat. */
export const QUIET_TASKS: ReadonlySet<string> = new Set(["pager"])

/** A session that waits for the person at a step, run by the agent the task was started with. */
const waitingSession = (agent: NativeAgent, phase: string, checkout: string, minutes = 4) => ({
  agent,
  phase,
  state: "waiting" as const,
  heartbeat: Date.now(),
  since: Date.now() - minutes * 60_000,
  checkout,
})

/**
 * The demo's tasks other than No double charges, which is the task of `task/` in every mode.
 * Each runs on Standard and has its documents written up to the step it has reached.
 */
export function makeTasks(variant: DemoVariant = {}): TaskDetail[] {
  return [
    ...extraTasks(variant),
    task("queue", "Queue migration", {
      branch: null,
      session: waitingSession("cursor", "plan", "/demo/acme/payments"),
      action: "review",
      gate: gate(NAMES.plan),
      comments: [
        {
          id: "c1",
          doc: NAMES.plan,
          quote: "switched job types use its default of five attempts",
          remark: "Three, not five. Support tickets spike when customers get five failure mails.",
          created: Date.now(),
        },
        {
          id: "c2",
          doc: NAMES.plan,
          quote: "Payment capture stays on the legacy client until every other type has moved",
          remark: "Agree. Try one real capture before it moves.",
          created: Date.now(),
        },
        {
          id: "c3",
          doc: NAMES.plan,
          quote: "Dead-letter handling stays on the existing page",
          remark: "Fine, but add it to the task as a follow-up so it is not lost.",
          created: Date.now(),
        },
      ],
    }),
    task("webhook", "Webhook retries", {
      branch: "webhook-retries",
      stage: "implement",
      ...building(22),
      session: {
        agent: "claude-code",
        phase: "implement",
        state: "busy",
        heartbeat: Date.now(),
        since: Date.now() - 22 * 60_000,
        checkout: "/demo/acme/payments",
      },
    }),
    // The Plan is approved and no build has started: the Implement start waits.
    task("invoice", "Invoice PDF totals", {
      branch: null,
      stage: "implement",
      type: "bugfix",
      action: "implement",
      session: waitingSession("codex", "implement", "/demo/acme/payments"),
    }),
    task("export", "Rate-limit the export API", {
      branch: "rate-limit-exports",
      project: "web",
      stage: "verify",
      action: "final",
      gate: gate("final"),
      ...resultOf("export", "open"),
      prDescription: PR_DESCRIPTION,
      evidence: ["export-1.png"],
    }),
    task("sso", "SSO group sync", {
      branch: "sso-group-sync",
      project: "web",
      stage: "verify",
      action: "final",
      gate: gate("final"),
      session: waitingSession("antigravity", "verify", "/demo/acme/web", 11),
      ...resultOf("sso", "open"),
    }),
    task("tokens", "Design tokens sync", {
      branch: "design-tokens-sync",
      project: "web",
      stage: "implement",
      ...building(38),
      session: {
        agent: "copilot",
        phase: "implement",
        state: "busy",
        heartbeat: Date.now(),
        since: Date.now() - 38 * 60_000,
        checkout: "/demo/acme/web-tokens",
      },
      helpers: [
        {
          id: "h1",
          kind: "helper",
          state: "running",
          started: Date.now() - 4 * 60_000,
          typical: 420_000,
          line: "Checks the contrast of every swatch in the style guide",
          at: Date.now(),
        },
      ],
    }),
    task("reindex", "Search reindex", {
      branch: null,
      project: "web",
      stage: "plan",
      session: waitingSession("pi", "plan", "/demo/acme/web", 9),
    }),
    task("pager", "Fix: pager skips the last page", {
      branch: "fix/pager-last-page",
      project: "cli",
      type: "bugfix",
      stage: "plan",
      // No word for twelve minutes: Home turns the row amber and offers the command that resumes it.
      session: {
        agent: "codex",
        phase: "plan",
        state: "busy",
        heartbeat: Date.now() - 12 * 60_000,
        since: Date.now() - 40 * 60_000,
        checkout: "/demo/tools/cli",
      },
    }),
    task(BANK_TASK, "Move payments to the new bank", {
      branch: null,
      stage: "implement",
      ...building(2 * 1440),
      session: waitingSession("claude-code", "implement", "/demo/acme/payments"),
    }),
    task("retry-audit", "Queue retry audit", {
      branch: null,
      stage: "plan",
      session: {
        agent: "grok",
        phase: "plan",
        state: "busy",
        heartbeat: Date.now(),
        since: Date.now() - 2 * 60_000,
        checkout: "/demo/acme/payments",
      },
      helpers: [
        // Helpers that read the code run about four minutes on this machine, so these have a bit over two left.
        {
          id: "h1",
          kind: "helper",
          state: "running",
          started: Date.now() - 95_000,
          typical: 240_000,
          line: "Tracing retry settings in jobs/retry.ts",
          at: Date.now(),
        },
        {
          id: "h2",
          kind: "helper",
          state: "running",
          started: Date.now() - 95_000,
          typical: 240_000,
          line: "Reading producer tests and the fake queue",
          at: Date.now(),
        },
      ],
    }),
    task("audit", "Audit log filters", {
      branch: "audit-log-filters",
      pullRequest: AUDIT_PULL_REQUEST,
      stage: "shipped",
      ...resultOf("audit", "decided"),
      closing: {
        shipped: new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10),
        touched: ["audit/filters.ts", "tests/audit/filters.test.ts"],
        how: "PR #411",
      },
      session: null,
    }),
    task("previews", "Cache invoice previews", {
      branch: "cache-invoice-previews",
      pullRequest: PREVIEWS_PULL_REQUEST,
      stage: "shipped",
      closing: {
        shipped: new Date().toISOString().slice(0, 10),
        touched: ["invoices/preview-cache.ts", "tests/invoices/preview-cache.test.ts"],
        how: "PR #419",
      },
      session: null,
    }),
    task("header", "Send Retry-After on refusals", {
      branch: "retry-after-header",
      project: "web",
      pullRequest: HEADER_PULL_REQUEST,
      stage: "shipped",
      closing: {
        shipped: new Date(Date.now() - 86_400_000).toISOString().slice(0, 10),
        touched: ["api/ratelimit/refuse.ts", "tests/api/refuse.test.ts"],
        how: "PR #428",
      },
      session: null,
    }),
    task("importer", "Old report CSV import", {
      branch: null,
      project: "web",
      stage: "abandoned",
      archived: true,
      session: null,
    }),
    task(EARLIER_TASK, "Ledger export to S3", {
      branch: null,
      ...NO_FACTORY,
      stage: "shipped",
      earlier: true,
      session: null,
      docs: Object.keys(EARLIER_DOCS).map((name) => ({
        name,
        label: name,
        exists: true,
        status: "",
        approved: false,
      })),
      pages: [],
    }),
    ...OLDER_WORK.map((work) =>
      task(work.task, work.title, {
        branch: null,
        stage: "shipped",
        closing: { shipped: shippedOn(work.days).shipped, touched: [], how: "shipped" },
        session: null,
      }),
    ),
  ]
}

/**
 * A task made with the earlier seven-step workflow (App Model: the sidebar's "Earlier workflow" row):
 * listed as ended, never continued; its Markdown files open as plain files under Files.
 */
export const EARLIER_TASK = "ledger-export"
export const EARLIER_DOCS: Record<string, string> = {
  "01-discuss.md": `# Ledger export to S3

## Your request

Finance wants the daily ledger as Parquet in S3, partitioned by day, so the warehouse stops reading the primary.

## Done means

1. Each day's ledger lands in \`s3://acme-ledger/date=YYYY-MM-DD/\` by 02:00 UTC.
2. A rerun of a day replaces its files and never doubles a row.
`,
  "03-plan.md": `# Plan: Ledger export to S3

## Approach

A nightly job reads the day's ledger rows from the read replica in pages of 50,000, writes Parquet with the
ledger's own schema, and swaps the day's prefix in one step, so a rerun replaces the day whole.
`,
  "07-review.md": `# Ledger export to S3

Shipped in pull request #388. The job ran for 14 nights without a missed day; the warehouse reads S3 now.
`,
}

/** The product task `?moment=` adds beside the demo task: its Plan, still being written, draws a wireframe. */
export const PRODUCT_TASK = "product-brief"
const PRODUCT_SLUG = "orders-keep-their-place"
const WIREFRAME = "orders-options"
/** The second artifact of the product task: a page taller than a preview, which scrolls in it. */
const TALL_PAGE = "orders-page"

/** A product task's Plan after its first questions: the wireframes stand in it before the page is drawn. */
const PRODUCT_PLAN = agreementText({
  title: "Orders keep their place",
  type: "feature",
  summary: `Going back from an order lands on the same page of the list, with the same row in view.

Two ways to lay out the list, drawn as grey boxes: the left keeps the page controls above the rows, the right pins them to the bottom of the window.

<!-- ql:artifact ${WIREFRAME} -->
<!-- /ql:artifact -->

The same list as a full page, with the controls open and every row it shows:

<!-- ql:artifact ${TALL_PAGE} -->
<!-- /ql:artifact -->`,
  done: [
    "Going back from an order shows the same page, the same filters and the same row in view.",
    "Opening the list from the menu shows the first page, as today.",
  ],
  out: ["Remembering the place across days or devices", "What the list shows and how it sorts"],
  decisions: [],
  decided: [
    ["What is the problem?", "Losing the place in a long list"],
    ["How will we know it works?", "Back lands on the row you left"],
    ["What ships first?", "Page, filters and row, for the open tab"],
  ],
  reviews: "Not read by a second agent yet.",
  checks: ["npm test"],
})

/** The wireframe's page: grey boxes with real labels and two screens side by side, as \`artifact new --wire\` writes it. */
export const PRODUCT_WIREFRAME = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${WIREFRAME}</title>
<style>
  :root { color-scheme: light; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 24px; background: #ffffff; color: #333333; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.5; }
  .screens { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 20px; align-items: start; }
  .screen { display: grid; gap: 10px; padding: 14px; border: 2px solid #999999; background: #f2f2f2; }
  .screen > h2 { margin: 0; font-size: 16px; }
  .box { padding: 8px 10px; border: 1px solid #bbbbbb; border-radius: 4px; background: #d9d9d9; }
  .box.action { width: max-content; background: #bbbbbb; font-weight: 600; }
</style>
</head>
<body>
<div class="screens">
  <div class="screen" id="screen-1" data-screen-label="1 Page controls above">
    <h2>Orders</h2>
    <div class="box">Page 3 of 12 · Previous · Next</div>
    <div class="box">Order 1042 · Acme GmbH · 214.00 EUR</div>
    <div class="box">Order 1043 · Northwind · 89.90 EUR</div>
    <div class="box action">Back to the row you left</div>
  </div>
  <div class="screen" id="screen-2" data-screen-label="2 Page controls below">
    <h2>Orders</h2>
    <div class="box">Order 1042 · Acme GmbH · 214.00 EUR</div>
    <div class="box">Order 1043 · Northwind · 89.90 EUR</div>
    <div class="box">Page 3 of 12 · Previous · Next</div>
    <div class="box action">Back to the row you left</div>
  </div>
</div>
</body>
</html>
`

/** The full orders page: far taller than the preview, so the preview scrolls (`artifact-preview-height.spec.ts`). */
export const PRODUCT_TALL_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${TALL_PAGE}</title>
<style>
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 32px; background: #ffffff; color: #1a1a1a; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; font-size: 14px; line-height: 1.5; }
  @media (prefers-color-scheme: dark) { body { background: #111111; color: #ececec; } .row, .actions button { border-color: #444444; } }
  h1 { margin: 0 0 16px; font-size: 22px; }
  .row { display: flex; justify-content: space-between; padding: 14px 0; border-bottom: 1px solid #d0d0d0; }
  .actions { margin-top: 24px; }
  .actions button { padding: 10px 18px; border: 1px solid #999999; border-radius: 6px; background: transparent; color: inherit; font: inherit; }
</style>
</head>
<body>
<h1 id="top">Orders</h1>
${Array.from({ length: 28 }, (_, i) => `<div class="row"><span>Order ${1040 + i} · ${["Acme GmbH", "Northwind", "Globex", "Initech"][i % 4]}</span><span>${(89.9 + i * 12.35).toFixed(2)} EUR</span></div>`).join("\n")}
<div class="actions"><button type="button" id="last-action">Back to the row you left</button></div>
</body>
</html>
`

/** A product task has only its Plan written, and that one in progress. */
const PRODUCT_FILES = taskFiles("acme/platform", PRODUCT_SLUG, "feature", (role) => role === "plan")
const PRODUCT_PLAN_FILE = NAMES.plan

/** The Plan's sections as the server cuts them, for the product task. */
export function productSections(name: string): DocSections | undefined {
  if (name !== PRODUCT_PLAN_FILE) return undefined
  return taskSections(name, PRODUCT_PLAN)
}

export const productDocument = (name: string): string | undefined =>
  name === PRODUCT_PLAN_FILE ? PRODUCT_PLAN : undefined

function productTask(now: number): TaskDetail {
  const base = demoTask("plan-reading", now)
  const files = PRODUCT_FILES
  return {
    ...base,
    id: PRODUCT_TASK,
    title: "Orders keep their place",
    slug: PRODUCT_SLUG,
    dir: `/demo/acme/platform/docs/plans/${PRODUCT_SLUG}`,
    branch: "main",
    created: now - 20 * 60_000,
    stage: "plan",
    files,
    docs: base.docs.map((doc) => ({ ...doc, exists: doc.name === PRODUCT_PLAN_FILE })),
    pages: STEPS.map((step) => stepPage(step, step === "plan" ? PRODUCT_PLAN : null)),
    items: [],
    openItems: 0,
    helpers: [],
    flow: null,
    showMe: [],
    session: {
      agent: "claude-code",
      phase: "plan",
      state: "waiting",
      heartbeat: now,
      since: now - 3 * 60_000,
      checkout: "/demo/acme/platform",
    },
  }
}

/** What `?moment=` adds beside the demo task: a product task. */
export const momentTasks = (now = Date.now()): TaskDetail[] => [productTask(now)]
