// A task at each of its three steps: the documents with their marked sections (the spec's marker
// list: name, args and the plain fallback) as the server sends them in `TaskDetail.pages`
// (src/server/step-pages.ts), and the task's state beside them. The illustration
// is the approved artifact's ("Builder converged on Michele's direction").

import type { Checklist, CheckRow } from "../../src/core/checklist.ts"
import { parseDoc } from "../../src/core/docs/frontmatter.ts"
import { docBlocks, markerKey } from "../../src/core/docs/markers.ts"
import { type DocRole, taskFiles } from "../../src/core/docs/names.ts"
import type { FlowStepId } from "../../src/core/flow.ts"

import type { Comment } from "../../src/core/gate/comments.ts"
import { defaultAnswers, type Item, type ItemKind, KIND_LABEL } from "../../src/core/items.ts"
import type { Need } from "../../src/core/need/need.ts"
import type { AnsweredQuestion, Question } from "../../src/core/task/question.ts"
import type { Timeline, TimelineSlice } from "../../src/core/timeline.ts"
import type { DocEntry, TaskDetail } from "../../src/server/api.ts"
import type { DocBlock, PageMarker, ServedPage } from "../../src/ui/step-page/document.ts"

export const SLUG = "2026-10-04-builder-converge"
export const TITLE = "Builder converged on Michele's direction"
/** 6 Oct 2026, 15:40 local time: the moment every fixture is drawn at. */
export const AT = new Date(2026, 9, 6, 15, 40).getTime()
const MIN = 60_000

/** A document cut at its markers by the core's own parser, frontmatter left out, as the server sends it. */
export function pageOf(markdown: string): { markers: PageMarker[]; blocks: DocBlock[] } {
  const { markers, blocks } = docBlocks(parseDoc(markdown).body)
  return { markers: markers.map((m) => ({ ...m, key: markerKey(m), edited: false })), blocks }
}

// ---------------------------------------------------------------- the three documents

/** The Plan: the problem, Done means with its steps, the scope, the screens, the approach and the calls. */
export const PLAN_MD = `# The Builder moves onto main, with org tokens and no worker of its own

## Summary

Three moves, in this order: the code moves onto main and drops the stack's changes; every call asks Kare IAM for the org's token; a published agent is edited on a copy.

**Size:** about 10 slices and 44 tasks

**Trust boundary:** every call carries the org token

## Problem

The Builder still runs on its own branch of the stack, with its own worker (builder-stg-01) and a fixed credential. Michele's tools and review flow live on main, so every fix lands twice.

> The Builder should run on latest main like everything else, with Michele's tools and review flow, and it should not need its own worker any more.

## Done means

Runs as: a script on the running Builder, on staging

### 1. The Builder runs on main without the stack's changes.

Built and tested on main; none of the stack's files are left.

| Step | Action | Expected |
|---|---|---|
| A1 | Build the Builder on main and list the stack's files | none of the shared, proto or Agent Worker changes are left |

### 2. A published agent is edited without touching the live one.

The live agent gives the same answer before and after the edit.

| Step | Action | Expected |
|---|---|---|
| A2 | Publish an agent, edit it, ask the live one | it answers as before, and the edit sits on a copy |

### 3. Every call uses the signed-in person's org.

| Step | Action | Expected |
|---|---|---|
| A3 | Run the end-to-end suite and count the calls | every call carries the org token |

### 4. builder-stg-01 is gone and nothing calls it.

| Step | Action | Expected |
|---|---|---|
| A4 | Search every service for the worker's address | nothing calls it |

## Scope

### In scope

- The Builder's editor, API and tests, moved onto main
- Org tokens for every call the Builder makes

### Out of scope

- Michele's review flow itself; the Builder only uses it
- Billing

## Interface

<!-- ql:artifact builder-editor -->
![The editor while a published agent is edited](artifacts/builder-editor.png)
<!-- /ql:artifact -->

## Approach

**Chosen:** The Builder moves onto main and drops the stack's changes; every call uses the org token.
**Gives:** One code path with Michele's tools and review flow.
**Costs:** A restart drops the sessions open at that moment.

## Decisions made for you

- **End-to-end tests run on staging, never production.** Production data stays out of the tests.
- **The editor saves a copy before the first change to a published agent.** The live agent keeps answering.

## Decided with you

<!-- ql:decided-by-you -->
| # | Question | Your answer |
|---|---|---|
| 6 | Who counts as staff on staging? | Every employee |
| 5 | Which login do the end-to-end clients use? | The CLIs' existing logins |
| 4 | Where do the end-to-end tests run? | Staging |
| 3 | Does a published agent keep answering while it is edited? | Yes, the edit works on a copy |
| 2 | Which token does a call use? | The org's, from Kare IAM |
| 1 | Does the Builder keep its own worker? | No |
<!-- /ql:decided-by-you -->

## Engineering decisions

### The Builder runs on main and drops the stack's changes

Shared, proto and Agent Worker changes go; Michele's tools replace them.

<!-- ql:decide d1 -->
**Your call:** waits for your review
<!-- /ql:decide -->

### Every call uses a 3-hour IAM token for the org

A long test run renews the token on its next call.

\`\`\`mermaid
flowchart LR
  B[Builder] -->|org token · 3 h| I[Kare IAM]
  B -->|writes as the user| A[Kare public API]
  B -->|same org token| P[Proving Ground]
\`\`\`

<!-- ql:decide d2 -->
**Your call:** waits for your review
<!-- /ql:decide -->

## Reviews

<!-- ql:reviews -->
<!-- /ql:reviews -->

<!-- ql:approve plan -->
Waits for Max's approval.
<!-- /ql:approve -->
`

/** Implement's people's file: what is being built, and what was decided while building. */
export const IMPLEMENT_MD = `# Builder converged on Michele's direction · the build

## Summary

<!-- ql:summary -->
Ten slices from the approved Plan, each test first. Slices that touch different parts run side by side.
<!-- /ql:summary -->

## Slices

<!-- ql:slices live -->
| # | Slice | In plain words | Now |
|---|---|---|---|
| 1 | Org token per call | Every call asks Kare IAM for the org's token | done |
| 2 | State in memory | A restart drops open sessions, and says so | done |
| 3 | Staging test worker | Tests run on staging through Michele's runner | task 4 of 7 |
| 4 | Paid plan unlocks the Builder | A test card in Stripe's test mode unlocks it | waits for a Stripe test key |
| 5–10 | … six more | | next |
<!-- /ql:slices -->

## Decided while building

<!-- ql:decisions -->
- Slice 1 · A token that runs out mid-session is renewed on the next call. Added with your OK, 14:31.
- Slice 2 · After a restart the editor names the dropped session instead of showing a blank page.
- Slice 3 · The staging worker reuses Michele's test runner rather than a copy.
<!-- /ql:decisions -->

## Known limits

<!-- ql:limits -->
<!-- /ql:limits -->
`

const VERIFY_HEAD = `# The Builder runs on main, with org tokens and no worker of its own

## Why

The Builder runs on main like everything else, so a fix lands once.

- The Builder runs on main; the stack's shared, proto and Agent Worker changes are gone.
- Every call asks Kare IAM for a 3-hour org token; the fixed credential is gone.
- A published agent is edited on a copy; the live one keeps answering.
- builder-stg-01 is retired.

## Code

<!-- ql:code -->
44 tasks in 10 slices · 3 of 4 points pass · security: nothing severe
<!-- /ql:code -->

Start with \`src/builder/staging/stream.ts\`, where the runner's lines reach the editor.
`

/** Verify's people's file while the agents check: the fourth point is still being checked. */
export const VERIFY_MD = `${VERIFY_HEAD}
## Done means

<!-- ql:acceptance -->
| Done means | Proof | |
|---|---|---|
| 1. Runs on main without the stack's changes | Built and tested on main; none of the stack's files left | passed |
| 2. A published agent is edited without touching the live one | ![Before and after](evidence/v2-live-untouched.png) | passed |
| 3. Every call uses the signed-in person's org | 214 calls in the end-to-end run, all with the org token | passed |
| 4. builder-stg-01 is gone and nothing calls it | | checking |
<!-- /ql:acceptance -->

## Checks

<!-- ql:stages -->
- Security review: the token never reaches the page. Nothing severe.
- Polish: 2 simplifications, 6 tests added.
<!-- /ql:stages -->

## Ship

<!-- ql:ship -->
Not shipped yet. Branch \`maxritter/builder-converge\`.
<!-- /ql:ship -->
`

/** Verify's people's file once every point passed: the page is the person's, and the pull request's description. */
export const VERIFY_YOURS_MD = `${VERIFY_HEAD.replace("3 of 4 points pass", "4 of 4 points pass")}
## Done means

<!-- ql:acceptance -->
4 of 4 points passed, checked by agents that did not write the code.
<!-- /ql:acceptance -->

## Checks

<!-- ql:stages -->
- Security review: the token never reaches the page. Nothing severe.
- Independent review: 4 of 4 points pass.
<!-- /ql:stages -->

## Ship

<!-- ql:ship -->
Not shipped yet. Branch \`maxritter/builder-converge\`.
<!-- /ql:ship -->
`

/** The three steps' files. */
const FILES: Record<FlowStepId, string> = {
  plan: "01-plan.md",
  implement: "02-implement.md",
  verify: "03-verify.md",
}
const MARKDOWN: Record<FlowStepId, string> = {
  plan: PLAN_MD,
  implement: IMPLEMENT_MD,
  verify: VERIFY_MD,
}
const ORDER: FlowStepId[] = ["plan", "implement", "verify"]

/** The states a fixture task stands in: the three steps, the Plan while the agent still asks, and Verify turned to the person. */
export type FixtureStep = FlowStepId | "asking" | "yours"

const stepOf = (step: FixtureStep): FlowStepId =>
  step === "asking" ? "plan" : step === "yours" ? "verify" : step

/** The three pages as the server sends them; the ones past `step` are not written. */
export function pagesUpTo(step: FixtureStep): ServedPage[] {
  const at = stepOf(step)
  return ORDER.map((s) => {
    const there = ORDER.indexOf(s) <= ORDER.indexOf(at)
    const body = there ? (s === "verify" && step === "yours" ? VERIFY_YOURS_MD : MARKDOWN[s]) : ""
    const { markers, blocks } = pageOf(body)
    return {
      step: s,
      name: FILES[s],
      exists: there && body !== "",
      writer: s === "implement" || s === "verify" ? "qualitylayer" : "agent",
      body,
      markers,
      blocks,
      problems: [],
      edited: false,
    }
  })
}

// ---------------------------------------------------------------- the state

function item(
  id: string,
  step: FlowStepId,
  kind: ItemKind,
  what: string,
  patch: Partial<Item> = {},
): Item {
  return {
    id,
    step,
    family: kind === "found" ? "fix" : kind === "confirm" ? "confirm" : "decide",
    kind,
    kindLabel: KIND_LABEL[kind],
    what,
    answers: defaultAnswers(kind),
    blocking: false,
    state: "open",
    digest: id,
    ...patch,
  }
}

/** A Your call: the only kind of decision a seven Plan asks the person to answer. */
const YOUR_CALL: NonNullable<Item["call"]> = { options: ["Agree", "Change"], recommended: 0 }

const POINTS = [
  "The Builder runs on main without the stack's shared, proto or Agent Worker changes.",
  "A published agent is edited and tested without touching the live one.",
  "Every call uses the signed-in person's org.",
  "builder-stg-01 is gone and nothing calls it.",
]

const answered = (n: number, question: string, choice: string, extra = {}): AnsweredQuestion => ({
  id: `q${n}`,
  number: n,
  question,
  choice,
  at: AT - (60 - n) * MIN,
  via: "app",
  delivered: true,
  choices: [choice, "Something else"],
  recommended: 0,
  ...extra,
})

const ANSWERED: AnsweredQuestion[] = [
  answered(1, "Does the Builder keep its own worker?", "No"),
  answered(2, "Which token does a call use?", "The org's, from Kare IAM"),
  answered(
    3,
    "Does a published agent keep answering while it is edited?",
    "Yes, the edit works on a copy",
  ),
  answered(4, "Where do the end-to-end tests run?", "Staging"),
  answered(5, "Which login do the end-to-end clients use?", "The CLIs' existing logins"),
  answered(6, "Who counts as staff on staging?", "Every employee"),
]

const QUESTION_7: Question = {
  id: "q7",
  number: 7,
  ahead: 5,
  question: "Keep open sessions across a restart?",
  why: "A restart drops only the sessions open at that moment. Storing them can be added later without changing anything else.",
  choices: [
    { label: "No, keep them in memory" },
    { label: "Yes, store them in Postgres" },
    { label: "Yes, store them in a file" },
  ],
  recommended: 0,
  asked: AT - 4 * MIN,
  agent: "claude-code",
}

/** The need of slice 4: what only the person can provide, raised while the build goes on. */
export const NEED: Need = {
  for: "T15",
  what: "A Stripe test key for slice 4",
  why: "Slice 4 charges a test card in Stripe's test mode to prove a paid plan unlocks the Builder. Codex has no Stripe account and cannot make one.",
  kind: "secret",
  check: "STRIPE_TEST_SECRET_KEY",
  steps: [
    "In Stripe's dashboard, test mode: Developers › API keys › Secret key.",
    "Add it to `.env.local` in this worktree as `STRIPE_TEST_SECRET_KEY=sk_test_…`",
  ],
  place: ".env.local",
  ignored: true,
  state: "open",
  opened: AT - 12 * MIN,
  waiting: null,
  set: null,
  reopened: null,
  resolved: null,
  told: false,
}

const SLICE_TITLES = [
  ["Org token per call", "Every call asks Kare IAM for the org's token", 3],
  ["State in memory", "A restart drops open sessions, and says so", 3],
  ["Staging test worker", "Tests run on staging through Michele's runner", 7],
  ["Paid plan unlocks the Builder", "A test card in Stripe's test mode unlocks it", 2],
  ["Retire builder-stg-01", "Nothing calls the old worker any more", 4],
  ["Org switcher in the editor", "The editor names the org every call uses", 5],
  ["Published agents edit a copy", "The live agent keeps answering while it is edited", 5],
  ["Review flow hand-off", "Michele's review flow takes the Builder's changes", 5],
  ["End-to-end suite on staging", "The CLIs' logins run the whole suite", 5],
  ["Docs and the changelog", "What changed, in the Builder's own docs", 5],
] as const

const CARD_TITLES: Record<string, string> = {
  T7: "A staging worker answers the Builder's test calls",
  T8: "Michele's runner runs the Builder's suite",
  T9: "The runner reports each test as it ends",
  T10: "Test results reach the editor as they come",
  T11: "Retries for a test that times out",
  T12: "Timeouts the staging runner keeps",
  T13: "The staging config, in one file",
  T14: "The paid plan's switch in the editor",
  T15: "A test card in Stripe's test mode unlocks the Builder",
}

/** Every slice of the Plan; `done` tasks are ticked in order, `building` names the running one. */
function slicesAt(done: number, building: string | null): TimelineSlice[] {
  let id = 0
  return SLICE_TITLES.map(([title, summary, count], index) => {
    const tasks = Array.from({ length: count }, () => {
      id++
      const tid = `T${id}`
      // Slice 4's first task is built while slice 3 runs: it needs nothing the key unlocks.
      const checked = id <= done || (building !== null && tid === "T14")
      return {
        id: tid,
        title: CARD_TITLES[tid] ?? `${title}, part ${id}`,
        checked,
        state: checked
          ? ("done" as const)
          : tid === building
            ? ("building" as const)
            : ("open" as const),
        objective: `${title}.`,
        files:
          tid === "T10"
            ? [
                { path: "src/builder/staging/stream.ts", mark: "+" as const, note: "" },
                { path: "src/editor/TestPanel.tsx", mark: "~" as const, note: "" },
              ]
            : [],
        testFirst:
          tid === "T10"
            ? { kind: "test" as const, text: "tests/builder/staging-stream.test.ts" }
            : null,
        dod:
          tid === "T10"
            ? ["each result shows in the editor within a second of the runner's line"]
            : [],
        proof: tid === "T10" ? "bun run test tests/builder/staging" : null,
        design: [],
        owner: null,
        userAction: null,
      }
    })
    return {
      n: index + 1,
      title,
      summary,
      validation: "",
      commit: index < 2 && done >= 6 ? `c0ffee${index + 1}` : null,
      tasks,
    }
  })
}

function timelineAt(done: number, building: string | null, notes: boolean): Timeline {
  const slices = slicesAt(done, building)
  return {
    slices,
    notes: notes
      ? [
          {
            task: "T2",
            kind: "agreed",
            text: "A token that runs out mid-session is renewed on the next call.",
            line: 4,
          },
          {
            task: "T5",
            kind: "tactical",
            text: "After a restart the editor names the dropped session instead of showing a blank page.",
            line: 5,
          },
          {
            task: "T8",
            kind: "tactical",
            text: "The staging worker reuses Michele's test runner rather than a copy.",
            line: 6,
          },
        ]
      : [],
    builder:
      building === null ? null : { task: building, line: "streams each test result", at: AT - MIN },
    judge: null,
    commits: [],
    plan: { commit: null, diff: "" },
    tries: [],
    notVerified: [],
    docsImpact: [],
    prerequisites: [],
    checks: 12,
    contracts: [],
  }
}

function checklistAt(): Checklist {
  const row = (n: number, state: CheckRow["state"], text: string, evidence?: string): CheckRow => ({
    id: `done:${n}`,
    label: POINTS[n - 1] as string,
    state,
    who: "Claude Code",
    ...(text !== "" ? { text } : {}),
    ...(evidence !== undefined ? { evidence } : {}),
  })
  return {
    groups: [
      {
        id: "done",
        title: "Done means",
        rows: [
          row(
            1,
            "passed",
            "Built and tested on main; none of the stack's files are left.",
            "v2-build-on-main.txt",
          ),
          row(
            2,
            "passed",
            "The live agent gave the same answer before and after the edit.",
            "v2-live-untouched.png",
          ),
          row(
            3,
            "passed",
            "214 calls in the end-to-end run, all with the org token.",
            "v2-e2e-calls.txt",
          ),
          row(
            4,
            "running",
            "An agent is calling the worker's old address from every service that knew it.",
          ),
        ],
      },
      {
        id: "review",
        title: "Reviews",
        rows: [{ id: "review", label: "Security review", state: "passed", text: "nothing severe" }],
      },
    ],
    total: 4,
    passed: 3,
    failed: 0,
    user: [],
    minutes: { checks: 2, checking: 11 },
    now: [{ who: "Claude Code", line: "calls the old worker's address from every service" }],
    rounds: 2,
    agents: 1,
    stale: [],
  }
}

const docsEntries = (step: FixtureStep): DocEntry[] =>
  ORDER.slice(0, ORDER.indexOf(stepOf(step)) + 1)
    .filter((s) => MARKDOWN[s] !== "")
    .map((s) => ({
      name: FILES[s],
      label: s,
      exists: true,
      status: "",
      approved: ORDER.indexOf(s) < ORDER.indexOf(stepOf(step)),
    }))

const comment = (
  id: string,
  doc: string,
  quote: string,
  remark: string,
  patch: Partial<Comment> = {},
): Comment => ({
  id,
  doc,
  quote,
  remark,
  created: AT - 30 * MIN,
  ...patch,
})

/** The task as the server sends it at `step`, with its step documents. */
export function stepTask(step: FixtureStep): TaskDetail & { pages: ServedPage[] } {
  const at = stepOf(step)
  const exists = (role: DocRole) => ORDER.indexOf(role) <= ORDER.indexOf(at)
  const base: TaskDetail = {
    id: `proj~${SLUG}`,
    files: taskFiles("builder", SLUG, "feature", exists),
    project: "proj",
    projectName: "builder",
    slug: SLUG,
    title: TITLE,
    type: "feature",
    answers: "app",
    overrides: [],
    stage: "plan",
    verifyMode: null,
    iterations: 0,
    created: AT - 3 * 3_600_000,
    dir: `/Users/max/repos/builder/docs/plans/${SLUG}`,
    gate: null,
    session: {
      agent: step === "implement" || step === "yours" ? "codex" : "claude-code",
      phase: at,
      state: "busy",
      heartbeat: AT - MIN,
      since: AT - 20 * MIN,
      checkout: "/Users/max/repos/builder",
    },
    progress: null,
    helpers: [],
    archived: false,
    branch: "maxritter/builder-converge",
    action: null,
    waitingSince: null,
    closing: null,
    slices: [],
    timeline: null,
    buildLog: null,
    quality: [],
    flow: null,
    implementStart: null,
    docs: docsEntries(step),
    comments: [],
    events: [],
    prDescription: null,
    verification: [],
    showMe: [],
    evidence: [],
    review: null,
    me: { name: "Max Ritter", email: "max@example.com" },
    items: [],
    answeredQuestions: ANSWERED,
  }
  const points = (states: Item["state"][], answers: (Item["answer"] | undefined)[]) =>
    item("plan:done:1", "plan", "done", "The checks the finished change must pass", {
      count: 4,
      answers: { options: ["agree"] },
      children: POINTS.map((what, i) =>
        item(`plan:done:1:${i + 1}`, "plan", "done", what, {
          answers: { options: ["agree", "change"], labels: { agree: "Looks right" } },
          state: states[i] ?? "open",
          ...(answers[i] !== undefined ? { answer: answers[i] } : {}),
        }),
      ),
    })
  const looked = { kind: "agree" as const, at: AT - 20 * MIN }

  if (step === "asking") {
    return {
      ...base,
      stage: "plan",
      question: QUESTION_7,
      questionWait: { at: AT - 5_000, id: "q7", pid: 1, waiting: true },
      items: [
        item("plan:question:7", "plan", "question", QUESTION_7.question, {
          kindLabel: "Question 7 · about 5 to come",
          family: "answer",
          blocking: true,
        }),
        points(["chosen", "chosen", "open", "open"], [looked, looked, undefined, undefined]),
      ],
      parts: {
        plan: {
          inScope: [
            "The Builder's editor, API and tests, moved onto main",
            "Org tokens for every call the Builder makes",
          ],
          outOfScope: ["Michele's review flow itself; the Builder only uses it", "Billing"],
          decided: [],
          assumptions: [],
        },
      },
      comments: [
        comment(
          "c-ben",
          "01-plan.md",
          POINTS[2] as string,
          "On staging the org is the test org, not the person's. Say which one counts there.",
          {
            item: "plan:done:1:3",
            author: "Ben Ortiz",
            source: "team",
            answer: "Asks it as question 8, after this one.",
          },
        ),
      ],
      pages: pagesUpTo("asking"),
    }
  }

  const planItems = (decided: boolean): Item[] => [
    item("plan:artifact:builder-editor", "plan", "mockup", "Is this the editor you expect?", {
      family: "look",
      media: {
        kind: "artifact",
        name: "artifacts/builder-editor.html",
        title: "the Builder's editor",
      },
      ...(decided
        ? { state: "settled" as const, answer: { kind: "agree" as const, at: AT - 3 * 3_600_000 } }
        : {}),
    }),
    item(
      "plan:decision:d1",
      "plan",
      "decision",
      "The Builder runs on main and drops the stack's changes",
      {
        why: "Shared, proto and Agent Worker changes go; Michele's tools replace them.",
        call: YOUR_CALL,
        ...(decided
          ? {
              state: "settled" as const,
              answer: { kind: "agree" as const, at: AT - 3 * 3_600_000 },
            }
          : { state: "chosen" as const, answer: { kind: "agree" as const, at: AT - 10 * MIN } }),
      },
    ),
    item("plan:decision:d2", "plan", "decision", "Agree with a 3-hour org token per call?", {
      call: YOUR_CALL,
      ...(decided
        ? { state: "settled" as const, answer: { kind: "agree" as const, at: AT - 3 * 3_600_000 } }
        : {}),
    }),
    item("plan:decided:1", "plan", "decided", "Change any you disagree with", {
      kindLabel: `${KIND_LABEL.decided} · 2`,
      count: 2,
      ...(decided ? { state: "settled" as const } : {}),
      children: [
        item(
          "plan:decided:1:1",
          "plan",
          "decided",
          "End-to-end tests run on staging, never production.",
          {
            answers: { options: [], link: "change" },
          },
        ),
        item(
          "plan:decided:1:2",
          "plan",
          "decided",
          "The editor saves a copy before the first change to a published agent.",
          {
            answers: { options: [], link: "change" },
          },
        ),
      ],
    }),
  ]
  const buildSlices = slicesAt(0, null).map((s) => ({
    n: s.n,
    title: s.title,
    validation: "",
    tasks: s.tasks.map((t) => ({ id: t.id, title: t.title, checked: false })),
    approved: false,
  }))

  if (step === "plan") {
    return {
      ...base,
      stage: "plan",
      action: "review",
      gate: {
        id: "g-plan",
        target: "01-plan.md",
        targets: ["01-plan.md"],
        opened: AT - 15 * MIN,
        decision: "pending",
        settled: false,
        locked: null,
        round: 1,
      },
      items: planItems(false),
      slices: buildSlices,
      timeline: timelineAt(0, null, false),
      comments: [
        comment(
          "c-michele",
          "01-plan.md",
          "Kare IAM",
          "A long test run can cross the 3 hours. Is the token renewed then, or does the run fail?",
          {
            item: "plan:decision:d2",
            pin: "node:I",
            author: "Michele Rossi",
            source: "team",
            answer: "Renewed on the next call. Added under decision 2.",
          },
        ),
      ],
      pages: pagesUpTo("plan"),
    }
  }

  const implementBase = {
    ...base,
    items: planItems(true),
    slices: buildSlices,
  }

  if (step === "implement") {
    return {
      ...implementBase,
      stage: "implement",
      live: { signals: null, progress: null, needs: [NEED], refusal: null, question: null },
      timeline: timelineAt(9, "T10", true),
      evidence: ["cp-2-restart.png", "cp-2-restart.webm"],
      helpers: [
        {
          id: "slice-3",
          line: "streams each test result",
          at: AT - MIN,
          state: "running",
          started: AT - 18 * MIN,
          typical: 98 * MIN,
        } as TaskDetail["helpers"][number],
      ],
      pages: pagesUpTo("implement"),
    }
  }

  const verifyItems: Item[] = [
    item(
      "verify:found:saved",
      "verify",
      "found",
      "“Saved” shows before the copy of a published agent is written",
      {
        why: "Seen once in 20 saves on staging; the copy was written 0.4 s later and nothing was lost.",
        media: { kind: "screenshot", name: "v2-saved-early.png", caption: "The moment it happens" },
      },
    ),
    item(
      "verify:confirm:michele",
      "verify",
      "confirm",
      "Michele's review flow reads right to Michele",
      {
        why: "A question of taste and of how Michele's team works; no agent can settle it.",
        blocking: true,
      },
    ),
  ]

  if (step === "verify") {
    return {
      ...implementBase,
      stage: "verify",
      verifyMode: "checking",
      items: [...planItems(true), ...verifyItems],
      timeline: timelineAt(44, null, true),
      checklist: checklistAt(),
      evidence: [
        "v2-live-untouched.png",
        "v2-saved-early.png",
        "v2-build-on-main.txt",
        "v2-e2e-calls.txt",
      ],
      quality: [
        {
          step: "security",
          state: "done",
          result: "the token never reaches the page. Nothing severe.",
        },
      ],
      pages: pagesUpTo("verify"),
    }
  }

  // Verify turned to the person: everything checked, the two open items settled, the final gate open.
  const settled = verifyItems.map((i, n) => ({
    ...i,
    state: "settled" as const,
    settledAt: AT - (n === 0 ? 48 : 30) * MIN,
    answer: {
      kind: n === 0 ? ("accept" as const) : ("confirm" as const),
      at: AT - (n === 0 ? 48 : 30) * MIN,
      by: "Max Ritter",
    },
  }))
  return {
    ...implementBase,
    stage: "verify",
    verifyMode: "yours",
    action: "final",
    gate: {
      id: "g-final",
      target: "final",
      targets: ["final"],
      opened: AT - 10 * MIN,
      decision: "pending",
      settled: false,
      locked: null,
      round: 1,
    },
    items: [...planItems(true), ...settled],
    timeline: timelineAt(44, null, true),
    checklist: {
      ...checklistAt(),
      passed: 4,
      groups: checklistAt().groups.map((g) => ({
        ...g,
        rows: g.rows.map((r) => ({ ...r, state: "passed" as const })),
      })),
    },
    answeredQuestions: [
      ...ANSWERED,
      answered(7, QUESTION_7.question, "No, keep them in memory", { kind: "unsure" }),
    ],
    review: {
      round: 2,
      judge: "claude-code",
      verified: true,
      doneMeans: [],
      tiles: [],
      pictures: [],
      proofs: [],
      second: null,
      tryIt: [{ text: "Start the Builder, then open it", command: "bun run dev:builder" }],
      notVerified: [],
      threads: [],
      reviewers: [],
      pushed: false,
      pr: null,
      approve: {
        pullRequest: { ok: true, reason: null },
        branch: "maxritter/builder-converge",
        commands: ["git push -u origin maxritter/builder-converge", "gh pr create --fill"],
        text: "git push -u origin maxritter/builder-converge\ngh pr create --fill",
        lastError: null,
      },
    },
    quality: [{ step: "security", state: "done", result: "nothing severe" }],
    comments: [
      comment(
        "c-try",
        "final",
        "Publish an agent, then edit it",
        "Tried it: the live agent kept answering while I edited. The copy is named “(copy)”; could it say “draft”?",
        {
          author: "Michele Rossi",
          source: "team",
          answer: "Kept out of this change; listed as a follow-up in the pull request.",
        },
      ),
    ],
    pages: pagesUpTo("yours"),
  }
}
