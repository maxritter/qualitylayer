// What the person reads at each stop of the payments task: the drawn page, and at the result the line of
// facts and the seven rows. The last area to patch, so the stop rests on everything the others said.

import type { StopFacts, StopPage, StopView } from "../../../core/stop/types.ts"
import type { TaskDetail } from "../../api.ts"
import type { DemoPageKey } from "../pages/index.ts"
import { demoFacts, demoStopPage, stopView } from "../stops.ts"
import type { Area } from "./area.ts"
import { waitingPaths } from "./diffs.ts"
import { LIGHT_PAGES, lightRows } from "./light.ts"
import { atReview, isLight, MOMENTS, type Moment } from "./moments.ts"
import { paymentRows } from "./proof.ts"
import { hasWaitLimit, setWaitLimit } from "./told.ts"
import { LEFT_RED, RED_BEFORE } from "./verify-docs.ts"

const PLAN_ASKS = "Review the Plan: what changes and for whom."
const RESULT_ASKS = "Review the finished change, its proof and the code."

/** The checks that passed, and those the review opens with although they are red. */
function checksAt(moment: Moment): Pick<StopFacts, "checks" | "red"> {
  if (moment === "verify-running" || moment === "verify-light") return { checks: null, red: [] }
  if (moment === "verify-red") return { checks: { passed: 3, failed: 0 }, red: [RED_BEFORE] }
  return { checks: { passed: 4, failed: 0 }, red: moment === "verify-left" ? [LEFT_RED] : [] }
}

const PLAN_STATE: Partial<Record<Moment, StopView["state"]>> = {
  "plan-approve": "open",
  "plan-revised": "open",
  "plan-light": "open",
}

const DRAWN: ReadonlySet<Moment> = new Set(["plan-findings", "plan-approve", "plan-revised"])

/** The Plan's page at a moment; null until it is drawn. */
function planPage(moment: Moment): StopPage | null {
  if (isLight(moment)) return demoStopPage("plan", LIGHT_PAGES.plan)
  const drawn = DRAWN.has(moment) || MOMENTS[moment].stage !== "plan"
  if (!drawn) return null
  if (!hasWaitLimit()) return demoStopPage("plan", "double-charges/plan")
  return demoStopPage("plan", "double-charges/plan-limited", {
    compare: moment === "plan-revised" || moment === "plan-changed",
    changedSinceApproval: moment === "plan-changed",
  })
}

function planStop(moment: Moment): StopView {
  const past = MOMENTS[moment].stage !== "plan"
  return stopView("plan", {
    gate: "plan",
    ask: PLAN_ASKS,
    state: past ? "decided" : (PLAN_STATE[moment] ?? "working"),
    page: planPage(moment),
  })
}

function resultDrawing(moment: Moment): DemoPageKey {
  if (!hasWaitLimit()) return "double-charges/verify-unlimited"
  return moment === "verify-left" ? "double-charges/verify-left" : "double-charges/verify"
}

function resultPage(moment: Moment, closed: boolean): StopPage | null {
  if (moment === "verify-light-ready") return demoStopPage("verify", LIGHT_PAGES.verify)
  if (moment === "verify-plain" || (!closed && !atReview(moment))) return null
  return demoStopPage(
    "verify",
    resultDrawing(moment),
    moment === "verify-rechecking" ? { older: [...waitingPaths()] } : {},
  )
}

function resultStop(moment: Moment): StopView | null {
  const { stage } = MOMENTS[moment]
  if (stage !== "verify" && stage !== "shipped") return null
  const closed = stage === "shipped"
  const proof = isLight(moment) ? lightRows(moment) : paymentRows(moment)
  const moved = moment === "verify-rechecking" || moment === "approved-recheck"
  return stopView("verify", {
    gate: "final",
    ask: RESULT_ASKS,
    state: closed ? "decided" : atReview(moment) ? "open" : "working",
    page: resultPage(moment, closed),
    facts: demoFacts(proof, { ...checksAt(moment), moved }),
    proof,
  })
}

/** The person's comment asked for a wait limit and the agent drew the page again: the earlier one is kept. */
export function redrawWithWaitLimit(task: TaskDetail): void {
  setWaitLimit(true)
  task.stops = { ...task.stops, plan: planStop("plan-revised") }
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
