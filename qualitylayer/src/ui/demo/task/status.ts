// What the status chip's panel lists beside the area modules' own helpers: the review of the Plan
// that starts with the first full draft (`plan-work`, `plan-findings`), still reading while the
// findings are folded in and finished by the time the person is asked (`plan-decide`,
// `plan-approve`). The panel names it in the Plan's words, never as a research helper. Also the
// text of the review files the Files tab's Reviews rows open in the Reader.

import type { Activity } from "../../../core/helpers.ts"
import type { Area } from "./area.ts"
import type { Moment } from "./moments.ts"

const REVIEWING: ReadonlySet<Moment> = new Set(["plan-work", "plan-findings"])
const REVIEWED: ReadonlySet<Moment> = new Set(["plan-decide", "plan-approve"])

/** The Plan review at a moment: reading the draft, or back with 18 findings the planner took. */
function planReview(moment: Moment, now: number): Activity | null {
  if (!REVIEWING.has(moment) && !REVIEWED.has(moment)) return null
  const done = REVIEWED.has(moment)
  return {
    id: "review-plan",
    kind: "review",
    label: "Codex review",
    state: done ? "done" : "running",
    started: now - (done ? 26 : 9) * 60_000,
    line: done ? "18 findings, all taken" : null,
    at: done ? now - 14 * 60_000 : null,
    findings: done ? 18 : null,
    typical: null,
  }
}

/** The other agents' reviews, verbatim as they would sit under `reviews/`. */
const REVIEW_FILES: Record<string, string> = {
  "reviews/plan.md": `# Second opinion on the Plan

Codex, GPT-6.3 Astra · read the Plan and its agents' file.

**Verdict:** REVISE · 18 items

1. The waiter's cursor is lost when a call starts between two polls.
2. A hash of tracked files misses an uncommitted edit.
3. Stopped can still hide a live question waiter.
`,
  "reviews/verify.md": `# Second opinion on the change

Codex, GPT-6.3 Astra · another vendor · read the Plan, the task cards, the build log and the diff.

**4 findings · 3 taken · 1 kept**

1. The wait returns before the ledger line is written.
2. A check's reuse key ignores an untracked file.
`,
}

export const status: Area = {
  documents: REVIEW_FILES,
  patch: (task, moment) => {
    const review = planReview(moment, task.session?.heartbeat ?? Date.now())
    return review === null ? task : { ...task, helpers: [...task.helpers, review] }
  },
}
