// The demo's small change, "Show invoice dates in the customer's time zone": one build step, no trust boundary.
// It runs on the demo task with only what makes it small changed: its Plan page says so, the start card names
// what the build skips, and one independent reviewer checks its three results.

import { type LaneRow, laneResult } from "../../../core/pages/lanes.ts"
import type { Flow } from "../../../core/scaling.ts"
import type { ProofRow, ProofRowState } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { liveReportOf, signalsOf, todoOf } from "../live-rows.ts"
import type { DemoPageKey } from "../pages/index.ts"
import { ACCEPTANCE_OUTPUT } from "../pictures.ts"
import { screenFile } from "../recorded-screens.ts"
import { invoiceDatesWalkthrough } from "../small-changes.ts"
import { smallTimeline } from "../small-timeline.ts"
import { type DemoPoint, proofRow } from "../stops.ts"
import type { Area } from "./area.ts"
import { sideOf } from "./base.ts"
import { isLight, MOMENTS, type Moment } from "./moments.ts"
import { stepPage } from "./page.ts"
import { checklistOf } from "./proof.ts"

/** The agent's one line when the build starts; the last clause is what a light task adds. */
const FLOW_LINE =
  "One build step in this session. A small change: no second opinion, and one independent reviewer."

const TITLE = "Show invoice dates in the customer's time zone"

/** The flow of a small task: no Security review, no second opinion, one fresh reviewer. */
const LIGHT_FLOW: Flow = {
  researchHelpers: false,
  security: false,
  planReview: "none",
  light: true,
  combinedReview: true,
  changeSecondOpinion: false,
  splitProposal: false,
}

/** The security scans of the small change: nothing found, two scanners had nothing to read. */
const LIGHT_SCANS = [
  "- scans · a41c9e2 · Betterleaks 8.30.0 · secrets · 4 files · none found",
  "- scans · a41c9e2 · OpenGrep 1.12.0 · code · 3 files · none found",
  "- scans · a41c9e2 · OSV-Scanner 2.3.0 · dependencies · not needed · no changed lockfile",
  "- scans · a41c9e2 · zizmor 1.5.2 · workflows · not needed · no changed GitHub workflow",
]

/** The six lanes of a small change while the judge reads: the lanes that do not apply are not run. */
export function lightLanes(scansOff = false, done = false): LaneRow[] {
  return [
    {
      id: "checks",
      who: "QualityLayer itself · no agent",
      state: "done",
      result: laneResult("done", ["372 test files pass"]),
    },
    scansOff
      ? {
          id: "scans",
          who: "QualityLayer itself · no agent",
          state: "skipped",
          result: laneResult("not run", ["off in Settings"]),
          why: "Off in Factories › Standard › Security scans.",
        }
      : {
          id: "scans",
          who: "QualityLayer itself · no agent",
          state: "done",
          result: laneResult("done", ["nothing blocking"]),
        },
    {
      id: "security",
      who: "a fresh agent · read-only",
      state: "skipped",
      result: laneResult("skipped", []),
      why: "Does not run because the Plan's Trust boundary line says none, and no agent instructions, hooks, package scripts or CI workflows changed.",
    },
    {
      id: "judge",
      who: "Claude Code · Opus 5.6 · never saw the build",
      state: done ? "done" : "running",
      result: done
        ? laneResult("done", ["3 of 3 results proven"])
        : laneResult("running", ["result 2 of 3"]),
    },
    {
      id: "second",
      who: "Codex · GPT-6.3 Astra · another vendor",
      state: "skipped",
      result: laneResult("skipped", []),
      why: "Does not run because the change is small: one screen's wording and no trust boundary.",
    },
    { id: "fix", who: "the build session", state: "waiting", result: "" },
  ]
}

export const LIGHT_PAGES: Record<"plan" | "verify", DemoPageKey> = {
  plan: "invoice-dates/plan",
  verify: "invoice-dates/verify",
}

const POINTS: DemoPoint[] = [
  {
    n: 1,
    title: "An invoice shows the date where the customer is",
    how: "An invoice made at 5:00 in Tokyo on 1 November says 1 November.",
    label: "Test",
    evidence: [{ file: `records/${ACCEPTANCE_OUTPUT.dates}`, kind: "output" }],
  },
  {
    n: 2,
    title: "The page, the PDF and the email show the same date",
    how: "One invoice, read in all three places.",
    label: "Screenshot",
    evidence: (["date-page-tokyo", "date-pdf-tokyo", "date-email-tokyo"] as const).map((name) => ({
      file: screenFile(name),
      kind: "picture" as const,
    })),
  },
  {
    n: 3,
    title: "Without a time zone the date stays in UTC and says so",
    how: "An account that has no time zone set.",
    label: "Screenshot",
    evidence: [{ file: screenFile("date-page-none"), kind: "picture" }],
  },
]

/** The first is proven while the reviewer is on the second. */
const stateOf = (n: number, at: Moment | "planned"): ProofRowState => {
  if (at === "planned" || MOMENTS[at].stage !== "verify") return "planned"
  return at === "verify-light" && n > 1 ? "checking" : "proven"
}

export const lightRows = (at: Moment | "planned"): ProofRow[] =>
  POINTS.map((point) => proofRow(point, stateOf(point.n, at)))

const WORD: Partial<Record<ProofRowState, string>> = { proven: "passed", checking: "checking" }

/** *Done means*, checked, as Verify's file writes it. */
export const lightProof = (at: Moment): string =>
  [
    "| Done means | Proof | |",
    "|---|---|---|",
    ...lightRows(at).map(
      (row) =>
        `| ${row.point}. ${row.title} | acceptance A${row.point} | ${WORD[row.state] ?? ""} |`,
    ),
  ].join("\n")

/** The one step of the small change while it is built, and once it is. */
const lightSide = (moment: Moment) =>
  sideOf(
    smallTimeline(
      invoiceDatesWalkthrough().slices,
      moment === "impl-light" ? 2 : 4,
      "showing the date on the invoice page",
    ),
  )

const building = (now: number): TaskDetail["live"] =>
  liveReportOf(
    signalsOf("claude-code", now, {
      tool: { at: now - 2_000, words: "Editing apps/web/src/invoices/InvoicePage.tsx" },
      todo: todoOf(
        invoiceDatesWalkthrough().slices.flatMap(({ tasks }) => tasks.map(({ title }) => title)),
        2,
        now,
      ),
    }),
  )

const LIGHT_PLAN = `---
title: ${TITLE}
type: feature
stage: plan
layout: three
---

# Plan: show an invoice's date where the customer is

## Summary

An invoice carries the date of the server's clock. After this change the page, the PDF and the email show the date in the customer's time zone.

**Size:** 1 slice and 4 tasks.
**Trust boundary:** none

## Done means

${POINTS.map(
  ({ n, title, how, label }) =>
    `### ${n}. ${title}\n\nBy a ${label.toLowerCase()}: ${how}\n\n| Step | Action | Expected |\n|---|---|---|\n| A${n} | ${how} | ${title} |\n`,
).join("\n")}
Runs as: a scripted run on the built App

## Scope

### Out of scope

- Asking customers for their time zone. Without one the date stays in UTC and says so.
`

export const LIGHT_SECOND = "**Second opinion** · not run: the change is small."

export const LIGHT_SECURITY = "Not run: the Plan's Trust boundary line says none."

/** The fix rounds of a small change, for agents/03-verify.md. */
export const LIGHT_FIX_ROUNDS = "- No fixes yet."

/** The recorded project checks of a small change, for agents/03-verify.md: no security review. */
export const lightChecks = (
  scansOff: boolean,
): string => `- all · a41c9e2 · \`bun run test\` · exit 0 · 188.0s
- all · a41c9e2 · \`bun run typecheck\` · exit 0 · 21.1s · reused
- all · a41c9e2 · \`bun run lint\` · exit 0 · 8.6s · reused${scansOff ? "" : `\n${LIGHT_SCANS.join("\n")}`}`

export const light: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    // The Plan of a small change: the system's pick and its one choice, until the approval.
    if (moment === "plan-light")
      task = {
        ...task,
        intake: {
          pick: "small",
          chosen: false,
          offered: true,
          reason: "3 files in one area · nothing untraced · no schema, backend or security surface",
        },
      }
    if (!isLight(moment)) return task
    return {
      ...task,
      title: TITLE,
      branch: "fix/invoice-dates",
      flow: LIGHT_FLOW,
      answeredQuestions: [],
      pages: task.pages?.map((page) =>
        page.step === "plan" ? stepPage("plan", LIGHT_PLAN) : page,
      ),
      ...(moment !== "plan-light" && moment !== "impl-start-light" ? lightSide(moment) : {}),
      ...(moment === "impl-light" ? { live: building(Date.now()) } : {}),
      ...(task.stage === "verify"
        ? {
            checklist: checklistOf(lightRows(moment)),
            verifyLanes: lightLanes(false, moment === "verify-light-ready"),
          }
        : {}),
      implementStart:
        task.implementStart === null
          ? null
          : { ...task.implementStart, slices: 1, tasks: 4, flowLine: FLOW_LINE },
    }
  },
}
