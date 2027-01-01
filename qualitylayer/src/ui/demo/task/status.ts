// What the status chip's panel lists beside the area modules' own helpers: the review of the Plan
// that starts with the first full draft (`plan-work`, `plan-findings`), still reading while the
// findings are folded in and finished by the time the person is asked (`plan-decide`,
// `plan-approve`). The panel names it in the Plan's words, never as a research helper. Also the
// text of the review files the Files tab's Reviews rows open in the Reader.

import type { Activity } from "../../../core/helpers.ts"
import type { Area } from "./area.ts"
import type { Moment } from "./moments.ts"
import { PLAN_POINTS } from "./plan.ts"

const REVIEWING: ReadonlySet<Moment> = new Set(["plan-findings"])
const REVIEWED: ReadonlySet<Moment> = new Set(["plan-approve", "plan-revised"])

/** The Plan review at a moment: reading the draft, or back with its points. */
function planReview(moment: Moment, now: number): Activity | null {
  if (!REVIEWING.has(moment) && !REVIEWED.has(moment)) return null
  const done = REVIEWED.has(moment)
  return {
    id: "review-plan",
    kind: "review",
    label: "Codex review",
    state: done ? "done" : "running",
    started: now - (done ? 26 : 9) * 60_000,
    line: done ? `${PLAN_POINTS.length} points, 7 taken` : null,
    at: done ? now - 14 * 60_000 : null,
    findings: done ? PLAN_POINTS.length : null,
    typical: null,
  }
}

/** The other agents' reviews, verbatim as they would sit under `reviews/`. */
const REVIEW_FILES: Record<string, string> = {
  "reviews/plan.md": `# Second opinion on the Plan

Codex, GPT-6.3 Astra · read the Plan and the code it touches.

**Verdict:** REVISE · ${PLAN_POINTS.length} items

${PLAN_POINTS.map(([point], at) => `${at + 1}. ${point}.`).join("\n")}
`,
  "reviews/verify.md": `# Second opinion on the change

Codex, GPT-6.3 Astra · another vendor · read the Plan and the diff.

**4 findings · 3 taken · 1 kept**

1. The key leaves out the currency: a charge of 8,400 in another currency would count as paid. Taken.
2. A worker whose clock is wrong parks orders too early. Taken: only the database's clock counts.
3. One test only repeats the retry table, so it can never fail. Taken: it is gone.
4. A silent payment is asked about every 2 seconds. Kept: the bank allows 50 questions a second.
`,
}

export const status: Area = {
  documents: REVIEW_FILES,
  patch: (task, moment) => {
    const review = planReview(moment, task.session?.heartbeat ?? Date.now())
    return review === null ? task : { ...task, helpers: [...task.helpers, review] }
  },
}
