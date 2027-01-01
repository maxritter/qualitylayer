// The demo's tasks other than No double charges (whose own content is `task/`): what each asks for, what was
// agreed, what its agent said and changed, and the three files that say so, written up to the step the task has
// reached. No repository is read; every service, path and number is made up.

import { NAMES, STEPS, type Step } from "../../core/docs/names.ts"
import { AUDIT_BUILD, auditRows } from "./older-task.ts"
import { OLDER_WORK } from "./shipped-work.ts"
import { agreementText, buildText, type DemoSlices, resultText } from "./step-text.ts"
import { type DemoPoint, proofRow } from "./stops.ts"

/** A changed file: its path, git's letter and its lines added and removed. */
type StoryFile = [path: string, status: "A" | "M", added: number, removed: number]

export type DemoStory = {
  title: string
  request: string
  problem: string
  /** What the agreement says will be different; the request stands in for it while the Plan is a draft. */
  summary?: string
  done: string[]
  out: string[]
  decisions?: string[]
  decided: [question: string, answer: string][]
  /** Nobody has read the Plan for the agent yet. */
  unread?: true
  /** What the agent said while it built, oldest first. */
  said?: string[]
  /** The slices of its build, and how many tasks are ticked; every one when absent. */
  slices?: DemoSlices
  ticked?: number
  files?: StoryFile[]
  /** What shows each result, in the order of `done`: a command QualityLayer ran, or null for a picture. */
  shown?: (string | null)[]
  /** A fresh reviewer read the change: it crosses a trust boundary. */
  reviewed?: true
  /** Why a result stands open at the review, by its number. */
  left?: Record<number, string>
  /** The task ended after its Plan: why. */
  stopped?: string
}

const STORIES: Record<string, DemoStory> = {
  queue: {
    title: "Queue migration",
    request:
      "Move our eleven job producers to the new queue client, and let on-call move each job type back without a deploy.",
    problem: "The legacy queue client is switched off next quarter.",
    summary:
      "All eleven producers send their jobs through one adapter. On-call moves each job type to the new queue client, or back, from a panel in the admin and without a deploy.",
    done: [
      "Each of the eleven producers sends its jobs through the adapter; none calls the legacy client directly.",
      "On-call moves one job type to the new client, or back, from the panel without a deploy.",
      "A job is tried three times, for every job type, before and after the move.",
      "One payment capture through the new client leaves one charge, and a rollback leaves none.",
    ],
    out: ["Dead-letter handling stays on the existing page", "Removing the legacy client"],
    decisions: [
      "The adapter is the one place a producer sends a job, so a type can move back at any time.",
      "Retries: switched job types use its default of five attempts. The others keep today's behaviour.",
      "Payment capture stays on the legacy client until every other type has moved: a duplicate cannot be undone.",
    ],
    decided: [
      ["How does on-call move a job type?", "A switch panel in the admin, no deploy"],
      ["When does payment capture move?", "Last, after one capture was tried"],
      ["Can on-call move a type back?", "Yes, from the same panel, at any time"],
    ],
    unread: true,
  },
  webhook: {
    title: "Webhook retries",
    request:
      "Retry a failed webhook delivery on a schedule, and show customers every attempt in the delivery log.",
    problem: "A webhook that fails once is lost, and nobody can see how many tries were made.",
    summary:
      "A webhook that fails is sent again after 1, 5 and 30 minutes. Customers see every attempt, with its answer, in the delivery log.",
    done: [
      "A delivery that fails twice arrives on the third attempt, after 1 and 5 minutes.",
      "The delivery log lists every attempt with its time, status and answer.",
      "A 4xx answer is final: it is not sent again.",
    ],
    out: ["Changes to the payload or the signature", "A schedule customers can change"],
    decisions: ["A retry is a delayed job on the queue, so nothing waits in memory."],
    decided: [
      ["How long between tries?", "1, 5 and 30 minutes"],
      ["Which answers are retried?", "Timeouts and 5xx; a 4xx is final"],
    ],
    said: [
      "The queue can delay a job already, so a retry is a job with a delay. No timer to write.",
      "A delivery that fails twice now arrives on the third attempt, six minutes later.",
      "A receiver that answered with a redirect was counted as delivered. I am fixing that with the retries.",
    ],
    slices: [
      ["Notice a failed delivery", ["Write the failing retry test"]],
      [
        "Send it again",
        ["Put the retry on the queue as a delayed job", "Treat a redirect as a failed delivery"],
      ],
      [
        "Back off between tries",
        ["Send it again after 1, 5 and 30 minutes", "Keep a 4xx answer final"],
      ],
      ["Count the attempts", ["Count the attempts on each delivery"]],
      [
        "Customers see every attempt",
        ["List each with its time, status and answer in the delivery log"],
      ],
      ["Prove it end to end", ["Try it with a receiver that fails twice"]],
    ],
    ticked: 3,
    files: [
      ["webhooks/deliver.ts", "M", 31, 9],
      ["webhooks/retry-schedule.ts", "A", 24, 0],
      ["db/schema/deliveries.ts", "M", 6, 0],
      ["tests/webhooks/retry.test.ts", "A", 58, 0],
    ],
  },
  invoice: {
    title: "Invoice PDF totals",
    request:
      "The PDF of an invoice sometimes shows a total one cent off from the invoice page. Fix it.",
    problem:
      "An invoice with two fractional lines differs by one cent between the PDF and the page.",
    summary:
      "The PDF adds up rounded lines, the invoice page adds up the full amounts and rounds once. Both now use the page's total: two lines of 10.004 give 20.01 in both places.",
    done: [
      "The invoice with two lines of 10.004 shows 20.01 in the PDF and on the page.",
      "A test fails by one cent on the code before the fix and passes after it.",
      "Every other recorded invoice keeps its total, with its tax and currency.",
    ],
    out: ["How a single line is rounded for display"],
    decisions: ["Both views call one function, so they cannot drift apart again."],
    decided: [["Which total is right?", "The page's: full amounts, rounded once"]],
  },
  export: {
    title: "Rate-limit the export API",
    request:
      "A script that exports too fast slows the reports database. Give each API key a limit, and let support raise it.",
    problem:
      "One customer's script exported every minute and pushed the reports database from 38 ms to 240 ms for everyone.",
    summary:
      "Each API key may export 60 times a minute, 20 on the free plan. Above that the API answers 429 and says how long to wait. Support raises a key's limit in the admin.",
    done: [
      "The API refuses the 61st export in a minute with 429 and says how long to wait.",
      "A refused customer sees a countdown on the page.",
      "A limit that support raises applies to the next export.",
    ],
    out: ["A limit on reads other than exports", "Filters and CSV columns"],
    decisions: [
      "The limit is read from the key on every export, so a raised limit needs no restart.",
    ],
    decided: [
      ["What is the limit?", "60 exports a minute for each key, 20 on the free plan"],
      ["Who raises a limit?", "Support, from the admin"],
    ],
    said: [
      "One check in front of the export route is enough: every export passes through it.",
      "A wait under a second was rounded down to 0. It is rounded up now, with a test for it.",
    ],
    slices: [
      [
        "The API refuses the 61st export in a minute",
        ["Count exports for each key", "Answer 429 and say how long to wait"],
      ],
      [
        "A refused customer sees a countdown",
        ["Show the wait on the export page", "Round a wait under a second up"],
      ],
      [
        "Support raises a limit",
        ["Add the limit to a key in the admin", "Read it on every export"],
      ],
    ],
    files: [
      ["api/ratelimit/budget.ts", "A", 46, 0],
      ["api/export/route.ts", "M", 12, 3],
      ["admin/keys/Limits.tsx", "M", 38, 6],
      ["tests/ratelimit.test.ts", "A", 71, 0],
    ],
    shown: [
      null,
      "npm test -- tests/export-page.test.tsx",
      "npm test -- tests/admin/limits.test.tsx",
    ],
  },
  sso: {
    title: "SSO group sync",
    request:
      "Keep a user's groups in step with the identity provider, so removing someone from a group removes their access.",
    problem:
      "Groups are copied once at sign-up. A person removed in the identity provider keeps their access until an admin notices.",
    summary:
      "The app reads the groups every ten minutes and at sign-in. Somebody removed from a group loses its access with the next sync.",
    done: [
      "A new group and its members appear with the next sync.",
      "Somebody removed from a group has no access through it after one sync.",
    ],
    out: ["Groups inside groups"],
    decisions: ["The sync signs a changed person in again, so no old access stays in a session."],
    decided: [["How often does it sync?", "Every ten minutes, and at sign-in"]],
    said: [
      "The session keeps a person's groups for an hour, so a sync alone would not remove access.",
      "The sync now clears the session of everybody it changed.",
    ],
    slices: [
      [
        "New groups and members appear",
        ["Read the groups every ten minutes", "Read them at sign-in"],
      ],
      [
        "Somebody removed loses their access",
        ["Take the group away with the next sync", "Clear the session of everybody it changed"],
      ],
    ],
    files: [
      ["auth/sync.ts", "M", 64, 18],
      ["auth/session.ts", "M", 15, 4],
      ["tests/auth/sync.test.ts", "A", 83, 0],
    ],
    shown: ["npm test -- tests/auth/sync.test.ts", "npm test -- tests/auth/session.test.ts"],
    reviewed: true,
    left: { 2: "the test provider has nobody in two groups, so that case was not tried" },
  },
  tokens: {
    title: "Design tokens sync",
    request:
      "Keep the app's colours in step with the Figma export, for the light and the dark theme.",
    problem: "Colours are copied by hand from the style guide, and the dark theme misses new ones.",
    summary:
      "The app takes its colours from the Figma export, for both themes. A colour changed in Figma reaches the app with the next export.",
    done: [
      "An export lists every colour by its CSS name, nested groups included.",
      "Switching the style guide to dark changes every colour.",
      "No fixed colour is left in the app, and a lint rule keeps it so.",
    ],
    out: ["Spacing and type tokens"],
    decisions: ["Each theme is a file of its own, so the theme a person picked keeps working."],
    decided: [["One file or two?", "One file for each theme"]],
    said: [
      "The real export nests its groups two levels deeper than the sample, so I read any depth.",
      "All 142 colours are in the light file. Three have no dark value and keep their light one.",
      "11 of 14 theme tests pass. The rest wait for the fallback I am writing now.",
    ],
    files: [
      ["tools/tokens/read.ts", "A", 52, 0],
      ["tools/tokens/names.ts", "A", 27, 0],
      ["tools/tokens/css.ts", "A", 41, 0],
      ["package.json", "M", 1, 0],
      ["tests/tokens/read.test.ts", "A", 38, 0],
      ["tests/tokens/css.test.ts", "A", 49, 0],
    ],
  },
  reindex: {
    title: "Search reindex",
    request: "Rebuild the search index when a document changes, instead of every night.",
    problem: "Search shows yesterday's documents until the nightly rebuild runs.",
    done: [
      "A changed document is found within a minute.",
      "The nightly rebuild still runs, as a safety net.",
    ],
    out: ["Changes to the ranking"],
    decided: [["How fresh must search be?", "Within a minute"]],
  },
  pager: {
    title: "Fix: pager skips the last page",
    request: "When a listing fills whole pages exactly, the last page never shows.",
    problem: "When a listing fills whole pages exactly, the last page never shows.",
    done: [
      "A listing of 40 rows at 20 a page shows both pages.",
      "A listing of 41 rows still shows three pages.",
    ],
    out: ["The page size and the key bindings"],
    decided: [["Is the page size part of this?", "No"]],
  },
  bank: {
    title: "Move payments to the new bank",
    request: "Move all payments from the old bank to the new one without a day of downtime.",
    problem: "The contract with the old bank ends in March.",
    done: [
      "Every payment of a week is the same at both banks.",
      "Customers pay through the new bank and notice nothing.",
    ],
    out: ["Payouts to shops"],
    decided: [["How long do both banks run side by side?", "One week"]],
  },
  "retry-audit": {
    title: "Queue retry audit",
    request: "Find out how every queue retry behaves today, before we change the queue client.",
    problem: "Nobody can say how often a job is tried again, or after how long.",
    done: [
      "A table lists how often and how long each producer retries.",
      "Each row names the line where the setting lives.",
    ],
    out: ["Changes to any retry setting"],
    decided: [["Which producers?", "All eleven"]],
  },
  audit: {
    title: "Audit log filters",
    request:
      "Let admins filter the audit log by actor and date range, and share a filtered view by link.",
    problem:
      "The audit log is one long list. Admins scroll for minutes to find what one person did.",
    summary:
      "Admins filter the audit log by person and by date. A copied link opens the same entries.",
    done: [
      "Picking a person shows only their entries.",
      "A date range includes its first and its last day.",
      "A copied link of a filtered log shows the same entries in a new tab.",
    ],
    out: ["An export of the filtered log"],
    decisions: ["The filters live in the address, so a link carries them."],
    decided: [["Where do filters live?", "In the address"]],
    files: [
      ["audit/filters.ts", "M", 38, 4],
      ["tests/audit/filters.test.ts", "A", 52, 0],
    ],
  },
  importer: {
    title: "Old report CSV import",
    request:
      "Let customers upload the CSV exports of the old reporting tool and see them as reports in the new one.",
    problem: "Customers who move from the old reporting tool lose their history.",
    summary:
      "Customers upload a CSV file from the old tool and see it as a report. Rows that cannot be read come back as a list.",
    done: [
      "A CSV file from the old tool imports with its column names unchanged.",
      "A row that cannot be read is listed, never dropped.",
      "An import of 50,000 rows ends in under a minute.",
    ],
    out: ["The old tool's saved views"],
    decisions: ["A file with other columns is refused with a clear message."],
    decided: [["Which formats?", "The old tool's one CSV format"]],
    stopped:
      "The task was dropped before the build: the old tool is switched off at the end of the month, and the customers who still use it were moved by hand.",
  },
}

/** The bug the extra "bug" task of the Plan states reproduces. */
const BUG_STORY: DemoStory = {
  title: "Exports time out for large accounts",
  request:
    "Harbor Supply says its order export downloads an empty file. Smaller accounts export without a problem.",
  problem: "Harbor Supply's export ends after 30 seconds with an empty file.",
  summary:
    "Harbor Supply has 120,000 orders. Its export asks the database once for every order, and after 30 seconds the connection closes on an empty file. The export now asks for 1,000 orders at a time and sends each block at once.",
  done: [
    "An export of 120,000 orders downloads completely.",
    "A small export is as fast as before.",
    "The columns of the file and their order stay the same.",
  ],
  out: ["A longer limit than 30 seconds", "The CSV columns and their order"],
  decided: [["How large may an export be?", "Any size"]],
}

/** The step each task has reached. */
type Reached = {
  through: Step
  /** The build waits to be started: it has written nothing yet. */
  starts?: boolean
  bug?: boolean
}

const REACHED: Record<string, Reached> = {
  queue: { through: "plan" },
  webhook: { through: "implement" },
  invoice: { through: "implement", starts: true, bug: true },
  export: { through: "verify" },
  sso: { through: "verify" },
  tokens: { through: "implement" },
  reindex: { through: "plan" },
  pager: { through: "plan", bug: true },
  bank: { through: "plan" },
  "retry-audit": { through: "plan" },
  audit: { through: "verify" },
  importer: { through: "plan" },
}
for (const { task, title, problem, summary } of OLDER_WORK) {
  STORIES[task] = {
    ...{ title, problem, summary, request: summary, done: [summary] },
    ...{ out: [], decided: [], shown: ["npm test"] },
  }
  REACHED[task] = { through: "verify" }
}

/** The steps a task has a file for. */
export function writtenSteps(id: string): Step[] {
  const reached = REACHED[id]
  if (reached === undefined) return []
  const last = STEPS.indexOf(reached.through)
  return STEPS.filter(
    (step, index) => index <= last && !(reached.starts === true && step === "implement"),
  )
}

/** The story of a demo task, for the change it made and what its agent does. */
export const storyOf = (id: string): DemoStory | undefined => STORIES[id]

/** The results of a task that came to its review, with what shows each. */
export function storyRows(id: string) {
  if (id === "audit") return auditRows()
  const { done = [], shown = [], left = {}, reviewed = false } = STORIES[id] ?? {}
  return done.map((title, at) => {
    const command = shown[at] ?? undefined
    const point: DemoPoint = {
      n: at + 1,
      title: title.replace(/\.$/, ""),
      ...(command === undefined ? {} : { command }),
      evidence: [
        command === undefined
          ? { file: `evidence/${id}-${at + 1}.png`, kind: "picture" }
          : { file: `records/${id}-${at + 1}.txt`, kind: "output" },
      ],
    }
    const why = left[at + 1]
    return proofRow(point, why === undefined ? "proven" : "not-shown", {
      reviewed,
      left: why ?? "",
    })
  })
}

const PROJECT_CHECKS = ["npm test", "npm run typecheck"]

function plan(story: DemoStory, bug: boolean): string {
  const { title, request, summary = request, done, out, decisions = [], decided } = story
  const read = story.summary !== undefined && story.unread !== true
  return agreementText({
    title,
    type: bug ? "bugfix" : "feature",
    summary,
    done,
    out,
    decisions,
    decided,
    ...(story.reviewed ? { boundary: "who has access to a group's pages." } : {}),
    reviews: read
      ? "A second agent read the Plan: nothing to fix."
      : "Not read by a second agent yet.",
    checks: PROJECT_CHECKS,
  })
}

const build = (id: string, { title, slices, ticked, said = [] }: DemoStory): string =>
  id === "audit" ? AUDIT_BUILD : buildText(title, { slices, ticked, said })

const result = (id: string, { title, problem, summary = "", reviewed }: DemoStory): string =>
  resultText(title, {
    why: problem,
    changed: summary,
    proof: storyRows(id),
    checks: [
      ...PROJECT_CHECKS.map((command) => `\`${command}\`: passed`),
      "Betterleaks: nothing found",
      "OpenGrep: nothing found",
      ...(reviewed ? ["Independent review: found something open"] : []),
    ],
  })

/** The task's files by name: written up to the step it has reached. */
export function storyDocuments(id: string): Record<string, string> {
  const story = STORIES[id]
  if (story === undefined) return {}
  const write: Record<Step, () => string> = {
    plan: () =>
      `${plan(story, REACHED[id]?.bug === true)}${story.stopped === undefined ? "" : `\n## Stopped\n\n${story.stopped}\n`}`,
    implement: () => build(id, story),
    verify: () => result(id, story),
  }
  return Object.fromEntries(writtenSteps(id).map((step) => [NAMES[step], write[step]()]))
}

/** The Plan of the export bug. */
export const bugPlan = (): string => plan(BUG_STORY, true)

export const PR_DESCRIPTION = `# Rate-limit the export API

Exports now share one per-account limit. A burst returns 429 with Retry-After; a later request succeeds.

## What changed

- One limiter wraps the export route.
- Existing filters and CSV columns are unchanged.
- The account page explains when the next export can run.

## Validation

- Burst scenario: 429 and Retry-After recorded.
- Separate accounts do not share a limit.
- Normal export and existing filter tests pass.

## Manual check

Try three exports in a row, wait for the displayed retry period, then export again.

All repository paths, checks and results in this demo are illustrative.`
