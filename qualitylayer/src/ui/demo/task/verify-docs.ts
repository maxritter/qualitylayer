// What Verify shows of the payments task beside its rows of proof: the checks, the scans and the reviewers as
// they stand at a moment, and the file QualityLayer writes of them.

import type { LaneRow } from "../../../core/pages/lanes.ts"
import { checksPassed, SCANS_CLEAR } from "../result.ts"
import { resultText } from "../step-text.ts"
import { atReview, type Moment } from "./moments.ts"
import { paymentRows } from "./proof.ts"
import { DEMO_WHY } from "./story-data.ts"
import { hasWaitLimit } from "./told.ts"

/** Where Verify stands: checks running, the reviewers reading, what it found being fixed, or the person's review. */
export type VerifyStage = "running" | "reading" | "red" | "fix" | "yours" | "left"

const STAGE_BY_MOMENT: Partial<Record<Moment, VerifyStage>> = {
  "verify-running": "running",
  "verify-checking": "reading",
  "verify-red": "red",
  "verify-fixing": "fix",
  "verify-rechecking": "fix",
  "verify-left": "left",
}

export const verifyStageOf = (moment: Moment): VerifyStage | null =>
  STAGE_BY_MOMENT[moment] ?? (atReview(moment) ? "yours" : null)

/** `?scans=off` (or Settings › Security scans Off): the lane says so and no scanner ran. */
const scansOff = (): boolean =>
  typeof location !== "undefined" && new URLSearchParams(location.search).get("scans") === "off"

export const scansLane = (): LaneRow =>
  scansOff()
    ? {
        ...SCANS_CLEAR,
        state: "skipped",
        result: "off in Settings",
      }
    : SCANS_CLEAR

type LaneAt = Pick<LaneRow, "state" | "result">
const WAITING: LaneAt = { state: "waiting", result: "" }
const RUNNING: LaneAt = { state: "running", result: "" }
const AGAIN: LaneAt = { state: "waiting", result: "again on the new code" }
const done = (...facts: string[]): LaneAt => ({ state: "done", result: facts.join(" · ") })

const CHECKS_AT: Partial<Record<VerifyStage, LaneAt>> = {
  running: RUNNING,
  fix: AGAIN,
  red: done("1 red before this change"),
  left: done("1 check still red"),
}

const SCANS_AT: Partial<Record<VerifyStage, LaneAt>> = { running: RUNNING, fix: AGAIN }

const JUDGE_AT: Record<VerifyStage, LaneAt> = {
  running: WAITING,
  reading: RUNNING,
  red: RUNNING,
  fix: { state: "fail", result: "2 findings" },
  yours: done("7 of 7 results proven"),
  left: done("6 of 7 results proven"),
}

/** The checks, the scans and the reviewers of the payments task. */
export function demoLanes(stage: VerifyStage): LaneRow[] {
  const reading = stage === "reading" || stage === "red"
  return [
    { ...checksPassed(), ...CHECKS_AT[stage] },
    { ...scansLane(), ...(scansOff() ? {} : SCANS_AT[stage]) },
    {
      id: "security",
      who: "a fresh agent",
      ...(stage === "running" ? WAITING : done("1 finding fixed", "2 smaller findings")),
    },
    {
      id: "judge",
      who: "Claude Code · Opus 5.6",
      ...JUDGE_AT[stage],
      ...(stage === "fix" ? { ended: Date.now() - 4 * 60_000 } : {}),
    },
    {
      id: "second",
      who: "Codex · GPT-6.3 Astra",
      ...(stage === "running" ? WAITING : reading ? RUNNING : done("4 findings")),
    },
  ]
}

/** The project check the agent could not make green, with the reason the review opens with. */
export const LEFT_RED = {
  name: "npm run test:e2e",
  why: "Not known to be red before: its browser does not start on this machine",
}
/** The check that failed on the code before the change too. */
export const RED_BEFORE = { name: "npm run build", why: "Red before this change" }

const WHAT_CHANGED = (waitLimit: boolean): string =>
  [
    "- Every payment has a key that is saved with its order, before the bank hears of it.",
    "- Without an answer we ask the bank about the key, and charge again only if nothing was paid.",
    "- The bank's answer, its message and a second tab all find the same payment. It is closed once.",
    `- While the bank is down, orders wait as “payment pending”.${waitLimit ? " After two hours an order is cancelled and the customer gets an email at once." : ""}`,
    "- Support sees every step of a payment on the order's page.",
    "- It goes live with 5 % of the payments and stops by itself at the first double charge.",
  ].join("\n")

/** What ran, as far as it ran. */
function checkLines(stage: VerifyStage): string[] {
  if (stage === "running") return []
  const build = stage === "red" ? `red. ${RED_BEFORE.why}` : "passed"
  return [
    "`npm run typecheck`: passed",
    "`npm run lint`: passed",
    "`npm test`: passed",
    `\`npm run build\`: ${build}`,
    ...(stage === "left" ? [`\`${LEFT_RED.name}\`: red. ${LEFT_RED.why}`] : []),
    ...(scansOff() ? [] : ["Betterleaks: nothing found", "OpenGrep: nothing found"]),
    ...(stage === "yours" || stage === "left" ? ["Independent review: passed"] : []),
  ]
}

/** `03-verify.md` at a moment; after the approval it is the one the person approved. */
export const verifyText = (moment: Moment): string => {
  const stage = verifyStageOf(moment) ?? "yours"
  return resultText("No double charges", {
    why: DEMO_WHY,
    changed: WHAT_CHANGED(hasWaitLimit()),
    proof: paymentRows(moment),
    checks: checkLines(stage),
  })
}
