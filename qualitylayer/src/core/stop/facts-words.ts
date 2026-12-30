// The one line above a page, in words. Pure: the App, the replies and the exports say the same.

import type { PassJudgedOn } from "../proof-words.ts"
import type { RedStanding } from "../red-checks.ts"
import type { StopFacts } from "./types.ts"

type Counted = Omit<StopFacts, "words">

const many = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`

/** Whether a check that is still red was red before this change. */
export const redBefore = ({ why }: { why?: string }): boolean =>
  why?.startsWith(RED_ON_BASE) === true

const CHANGED = "Check changed by the agent"
/** An approved check that the agent's amendment replaced or took out: it was due and did not run. */
export const checkChanged = ({ approved, now }: { approved: string; now?: string }) => ({
  name: CHANGED,
  why: `\`${approved}\` → ${now ? `\`${now}\`` : "nothing"}`,
})

/** What stands behind a check the review opens with although it is red: since when, and why it stays. */
export function redWhy(found: Extract<RedStanding, { state: "on_base" | "kept" }>): string {
  if (found.state === "on_base") return [RED_ON_BASE, found.reason].filter(Boolean).join(": ")
  const since = found.since === "change" ? "New with this change" : "Not known to be red before"
  return `${since}: ${found.reason}`
}

/** The checks that are open: failed, due and not run, red before this change, still red. */
export function openChecks({ checks, notRun, red }: Omit<Counted, "points" | "moved">): string[] {
  const before = red.filter(redBefore).length
  return [
    ...(checks !== null && checks.failed > 0 ? [`${many(checks.failed, "check")} failed`] : []),
    ...(notRun.length > 0 ? [`${many(notRun.length, "check")} not run`] : []),
    ...(red.length > before ? [`${many(red.length - before, "check")} still red`] : []),
    ...(before > 0 ? [`${many(before, "check")} red before this change`] : []),
  ]
}

/** What moved where the code did not. */
export const PLAN_MOVED = "the Plan or its review changed since"

function movedWords({ commit, code }: PassJudgedOn): string {
  if (!code) return PLAN_MOVED
  return `the code changed since${commit ? ` commit ${commit}` : ""}`
}

/** What a moved proof was given on when the caller does not say: this task's code. */
const CODE_MOVED: PassJudgedOn = { commit: null, code: true }

/**
 * `6 of 6 proven · all checks passed`, or what is open first: failed, still the person's, not run,
 * red before this change, and that the code moved. `said`: what a point is, `proven` or `hold`.
 * `judged`: what the proof was given on, where something moved since.
 */
export function factsWords(
  facts: Counted,
  said: "proven" | "hold" = "proven",
  judged: PassJudgedOn = CODE_MOVED,
): string {
  const { points, checks, moved } = facts
  const lead = points === null ? [] : [`${points.proven} of ${points.total} ${said}`]
  const open = [
    ...(points !== null && points.failed > 0 ? [`${points.failed} failed`] : []),
    ...(points !== null && points.yours > 0 ? [`${points.yours} yours to confirm`] : []),
    ...openChecks(facts),
    ...(moved ? [movedWords(judged)] : []),
  ]
  const changed = facts.notRun
    .filter(({ name }) => name === CHANGED)
    .map(({ name, why }) => `. ${name}: ${why}`)
  if (open.length > 0) return `${[...lead, ...open].join(", ")}${changed.join("")}`
  return [...lead, ...(checks !== null && checks.passed > 0 ? ["all checks passed"] : [])].join(
    " · ",
  )
}

const RED_ON_BASE = "Red before this change"
