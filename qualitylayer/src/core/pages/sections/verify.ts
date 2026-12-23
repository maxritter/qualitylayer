// The sections QualityLayer writes in a task's Verify documents while the agents check, one writer
// per `ql:` marker. The people's file (03-verify.md) holds the summary and one line per stage; the
// agents' file (agents/03-verify.md) holds what the agents fix from: what the fix round needs, the findings, the
// recorded project checks, the second opinion and the fix rounds. Done means with its proof is drawn
// by `fallbackOf` (render.ts). Plain Markdown: GitHub and an editor read exactly this.

import { stagesText } from "../lanes.ts"
import type { PageState, SectionWriters } from "../render.ts"
import { reviewedByText } from "./plan.ts"

const KIND_WORDS: Record<string, string> = {
  done: "Point",
  scenario: "Scenario",
  acceptance: "Acceptance",
  task: "Task",
  check: "Check",
  review: "Review",
}

/** What the last judgement left failing: one line per point, scenario or task, with what it needs. */
export function fixRoundText(needs: PageState["fixNeeds"], points = 1): string {
  if (needs === undefined) return "Not judged yet."
  if (needs.length === 0)
    return points > 0 ? "Nothing to fix: every point passes." : "Nothing to fix."
  return needs
    .map((need) => {
      const word = KIND_WORDS[need.kind] ?? need.kind
      const lead = need.subject === "" ? word : `${word} ${need.subject}`
      return `- **${lead}.** ${need.text}`
    })
    .join("\n")
}

/** The open review lines with the build session's answer to each, then the security review's result. */
export function findingsText(state: Pick<PageState, "findings" | "checks">): string {
  const lines = [
    ...state.findings.map((finding) => {
      const answer = finding.answer
      return `- ${finding.text}${answer !== undefined ? ` · ${answer.kind}${answer.note !== undefined ? `: ${answer.note}` : ""}` : ""}`
    }),
    ...state.checks.map((check) => `- ${check.label}: ${check.result}`),
  ]
  return lines.length === 0 ? "None." : lines.join("\n")
}

export const verifySections: SectionWriters = {
  /** The round and its result. */
  summary: (state) => state.records?.verifySummary ?? null,
  /** One line per stage: checks and security, independent review, fix round, recheck. */
  stages: (state) => (state.records === undefined ? null : stagesText(state.records.stages)),
  /** What the fix round works from. */
  "fix-round": (state) => fixRoundText(state.fixNeeds, state.done.length),
  /** The open review lines and the security result. */
  findings: (state) => findingsText(state),
  /** The recorded project checks, one line each. */
  checks: (state) =>
    state.records === undefined
      ? null
      : state.records.checks.length === 0
        ? "Not run yet."
        : state.records.checks.join("\n"),
  /** Per round: what the build session fixed. */
  "fix-rounds": (state) =>
    state.records === undefined
      ? null
      : state.records.fixRounds.length === 0
        ? "None so far."
        : state.records.fixRounds.join("\n"),
  /** The second opinion's findings and answers, from reviews/verify.md. */
  reviews: (state) => {
    if (state.records === undefined) return null
    if (state.records.second === undefined) {
      const lane = state.records.lanes.find((l) => l.id === "second")
      // The lane says why it did not run: the change is not risky, or Settings or the task said no.
      return lane?.state === "skipped"
        ? (lane.why ?? "Not run: the change is not risky.")
        : "Not started yet."
    }
    return reviewedByText({ ...state, planReview: state.records.second }, "the change")
  },
}
