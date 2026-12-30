// The one line above a page, in words. Pure: the App, the replies and the exports say the same.

import type { PassJudgedOn } from "../proof-words.ts"
import type { RedStanding } from "../red-checks.ts"
import { names } from "../ship/commit-stopped.ts"
import { LEFT_OPEN } from "./point-words.ts"
import type { ProofRow, StopFacts } from "./types.ts"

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
export function openChecks({
  checks,
  notRun,
  red,
}: Pick<Counted, "checks" | "notRun" | "red">): string[] {
  const before = red.filter(redBefore).length
  return [
    ...(checks !== null && checks.failed > 0 ? [`${many(checks.failed, "check")} failed`] : []),
    ...(notRun.length > 0 ? [`${many(notRun.length, "check")} not run`] : []),
    ...(red.length > before ? [`${many(red.length - before, "check")} still red`] : []),
    ...(before > 0 ? [`${many(before, "check")} red before this change`] : []),
  ]
}

const MAX = { words: 160, named: 3 }
const short = (text: string): string =>
  text.length > MAX.words ? `${text.slice(0, MAX.words).trimEnd()}…` : text

/** Everything that stays open, each with its reason: what is left, and the checks that are still red. */
export const openThings = ({ left = [], red }: Pick<Counted, "left" | "red">): string[] => [
  ...left.map(({ what, why }) => `${what}: ${why}`),
  ...red.map(({ name, why }) => `\`${name}\` is red. ${why}`),
]

/** The same for a pull request, which others may read before the fix: a security finding is only counted. */
export function publicThings({
  left = [],
  red,
  smaller = [],
}: Pick<Counted, "left" | "red" | "smaller">): string[] {
  const small = smaller.filter(({ security }) => security).length
  const reasons = Map.groupBy(
    left.filter(({ security }) => security),
    ({ why }) => why.replace(/\.$/, ""),
  )
  return [
    ...[...reasons].map(
      ([why, found]) =>
        `${many(found.length, "security finding")} left open: ${why}, described in the task's review`,
    ),
    ...openThings({ left: left.filter(({ security }) => !security), red }),
    ...(small > 0
      ? [`${many(small, "smaller security finding")}, described in the task's review`]
      : []),
    ...smaller.flatMap(({ what, security }) => (security ? [] : [`Smaller: ${what}`])),
  ]
}

/** The same in the one line above a page: the first ones, cut to a line's length. */
function namedOpen(facts: Counted): string {
  const all = openThings(facts)
  const more = all.length - MAX.named
  const named = all.slice(0, MAX.named).map((each) => `. ${short(each).replace(/\.$/, "")}`)
  return `${named.join("")}${more > 0 ? `. And ${more} more left open` : ""}`
}

/** That the checks and proofs ran with files the change does not hold; empty where they did not. */
export const besideWords = ({ beside = [] }: Pick<Counted, "beside">): string =>
  beside.length === 0
    ? ""
    : `Checks ran with ${names(beside)}, which ${beside.length === 1 ? "is" : "are"} not in this change`

/** That a push would publish a file with a secret's name; empty without one. */
export const secretWords = (files: readonly string[]): string =>
  files.length === 0
    ? ""
    : `The commits of this change hold ${names([...files])}, by ${files.length === 1 ? "its name a secret" : "their names secrets"}: a push publishes ${files.length === 1 ? "it" : "them"}`

/** What the person has to know beside the counts, a sentence each. */
export const alsoSaid = (facts: Pick<Counted, "beside" | "secrets">): string[] =>
  [secretWords(facts.secrets ?? []), besideWords(facts)].filter(Boolean)

/** A point that failed and was left with a reason is told once, as left open. */
const failedPoints = (rows: readonly ProofRow[]): number =>
  rows.filter(({ state, otherwise }) => state === "failed" && !otherwise?.startsWith(LEFT_OPEN))
    .length

/**
 * The line for a pull request, whose readers know neither the App nor the task: what is proven and open,
 * how many checks passed, and by name what did not run. The text under it lists what is left open.
 */
export function countedWords(facts: StopFacts | null, rows: readonly ProofRow[]): string {
  if (facts === null) return ""
  const { points, checks, notRun, left = [] } = facts
  const failed = failedPoints(rows)
  const counted = [
    ...(points === null ? [] : [`${points.proven} of ${points.total} proven`]),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(points !== null && points.yours > 0 ? [`${points.yours} to confirm by hand`] : []),
    ...openChecks({ ...facts, notRun: [] }),
    ...(left.length > 0 ? [`${left.length} left open`] : []),
  ].join(", ")
  const missed = notRun.map(({ name, why }) => (why ? `${name} (${why})` : name)).join(", ")
  return [
    counted,
    checks !== null && checks.passed > 0 ? `${many(checks.passed, "check")} passed` : "",
    missed === "" ? "" : `not run: ${missed}`,
    besideWords(facts),
    /the (?:code changed|Plan or its review changed) since(?: commit \w+)?/.exec(facts.words)?.[0],
  ]
    .filter(Boolean)
    .join(" · ")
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
    ...(facts.left?.length ? [`${facts.left.length} left open`] : []),
    ...(moved ? [movedWords(judged)] : []),
  ]
  const changed = facts.notRun
    .filter(({ name }) => name === CHANGED)
    .map(({ name, why }) => `. ${name}: ${why}`)
  const smaller = facts.smaller?.length ?? 0
  const beside = [...alsoSaid(facts), ...(smaller > 0 ? [many(smaller, "smaller finding")] : [])]
    .map((each) => `. ${each}`)
    .join("")
  if (open.length > 0)
    return `${[...lead, ...open].join(", ")}${changed.join("")}${beside}${namedOpen(facts)}`
  const passed = checks !== null && checks.passed > 0 ? ["all checks passed"] : []
  return `${[...lead, ...passed].join(" · ")}${beside}`
}

const RED_ON_BASE = "Red before this change"
