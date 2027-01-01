// How a change was proven, in one line for a pull request. Pure.

import { besideWords, openChecks } from "./facts-words.ts"
import { LEFT_OPEN } from "./point-words.ts"
import type { ProofRow, StopFacts } from "./types.ts"

/** A point that failed and was left with a reason is told once, as left open. */
const failedPoints = (rows: readonly ProofRow[]): number =>
  rows.filter(({ state, otherwise }) => state === "failed" && !otherwise?.startsWith(LEFT_OPEN))
    .length

/**
 * The line for a pull request, whose readers know neither the App nor the task: what passed and what did not
 * run, by name, and how much of what was agreed is not shown. The text under it lists what is left open.
 * `passed`: the checks by name (`passedLine`).
 */
export function countedWords(
  facts: StopFacts | null,
  rows: readonly ProofRow[],
  passed: string,
): string {
  if (facts === null) return ""
  const { points, notRun, left = [] } = facts
  const failed = failedPoints(rows)
  const counted = [
    ...(points === null || points.proven === points.total
      ? []
      : [`${points.proven} of ${points.total} agreed results shown`]),
    ...(failed > 0 ? [`${failed} failed`] : []),
    ...(points !== null && points.yours > 0 ? [`${points.yours} to confirm by hand`] : []),
    ...openChecks({ ...facts, notRun: [] }),
    ...(left.length > 0 ? [`${left.length} left open`] : []),
  ].join(", ")
  const missed = notRun.map(({ name, why }) => (why ? `${name} (${why})` : name)).join(", ")
  const moved = /the (?:code changed|Plan or its review changed) since(?: commit \w+)?/.exec(
    facts.words,
  )?.[0]
  const open = [counted, missed === "" ? "" : `not run: ${missed}`, besideWords(facts), moved]
    .filter(Boolean)
    .join(" · ")
  const said = open === "" ? "" : `${open.charAt(0).toUpperCase()}${open.slice(1)}.`
  return [passed, said].filter(Boolean).join(" ")
}
