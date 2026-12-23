// What the person reads at each stop of the usage-billing task: the drawn page, the line of facts and the six
// rows, at every moment. The last area to patch, so the stop rests on everything the others said.

import type { StopPage, StopView } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import { demoFacts, demoStopPage, stopView } from "../stops.ts"
import type { Area } from "./area.ts"
import { LIGHT_PAGES, lightRows } from "./light.ts"
import { atReview, isLight, MOMENTS, type Moment } from "./moments.ts"
import { billingRows } from "./proof.ts"
import { hasCap, setCap } from "./told.ts"

const PLAN_ASKS = "Review the Plan: what changes, for whom, and how it will be proven."
const RESULT_ASKS = "Review the finished change, its proof and the code."

/** The project's own four checks. */
const CHECKS = { passed: 4, failed: 0 }
const RED = [{ name: "npm run build", why: "Red before this change" }]

/** The two files the fix after the person's comment changed. */
const MOVED = ["services/billing/src/alerts.ts", "tests/billing/alerts.test.ts"]

const PLAN_STATE: Partial<Record<Moment, StopView["state"]>> = {
  "plan-approve": "open",
  "plan-capped": "open",
  "plan-light": "open",
}

const DRAWN: ReadonlySet<Moment> = new Set(["plan-findings", "plan-approve", "plan-capped"])

/** The Plan's page at a moment; null until it is drawn. */
function planPage(moment: Moment): StopPage | null {
  if (isLight(moment)) return demoStopPage("plan", LIGHT_PAGES.plan)
  const drawn = DRAWN.has(moment) || MOMENTS[moment].stage !== "plan"
  if (!drawn) return null
  if (!hasCap()) return demoStopPage("plan", "usage-billing/plan")
  return demoStopPage("plan", "usage-billing/plan-capped", {
    compare: moment === "plan-capped" || moment === "plan-changed",
    changedSinceApproval: moment === "plan-changed",
  })
}

function planStop(moment: Moment): StopView {
  const page = planPage(moment)
  const past = MOMENTS[moment].stage !== "plan"
  const rows = isLight(moment) ? lightRows("planned") : billingRows("planned")
  return stopView("plan", {
    gate: "plan",
    ask: PLAN_ASKS,
    state: past ? "decided" : (PLAN_STATE[moment] ?? "working"),
    page,
    proof: page === null ? [] : rows,
  })
}

function resultPage(moment: Moment, closed: boolean): StopPage | null {
  if (moment === "verify-light-ready") return demoStopPage("verify", LIGHT_PAGES.verify)
  if (!closed && !atReview(moment)) return null
  return demoStopPage(
    "verify",
    hasCap() ? "usage-billing/verify" : "usage-billing/verify-serving",
    moment === "verify-rechecking" ? { older: MOVED } : {},
  )
}

function resultStop(moment: Moment): StopView | null {
  const { stage } = MOMENTS[moment]
  if (stage !== "verify" && stage !== "shipped") return null
  const closed = stage === "shipped"
  const proof = isLight(moment) ? lightRows(moment) : billingRows(moment)
  const moved = moment === "verify-rechecking" || moment === "approved-recheck"
  return stopView("verify", {
    gate: "final",
    ask: RESULT_ASKS,
    state: closed ? "decided" : atReview(moment) ? "open" : "working",
    page: resultPage(moment, closed),
    facts: demoFacts(proof, {
      checks: moment === "verify-red" ? { passed: 3, failed: 0 } : CHECKS,
      red: moment === "verify-red" ? RED : [],
      moved,
    }),
    proof,
  })
}

/** The person's comment asked for a cap and the agent drew the page again: the earlier one is kept. */
export function redrawWithCap(task: TaskDetail): void {
  setCap(true)
  task.stops = { ...task.stops, plan: planStop("plan-capped") }
}

export const stops: Area = {
  patch: (task: TaskDetail, moment: Moment): TaskDetail => {
    if (moment === "plan-handed-back") return task
    const result = resultStop(moment)
    return {
      ...task,
      stops: { plan: planStop(moment), ...(result === null ? {} : { verify: result }) },
    }
  },
}
