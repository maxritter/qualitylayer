// Text and line formatters shared across Verify's step records.

import type { CheckRecord } from "../checks.ts"
import type { BuildLog } from "../docs/build-log.ts"

export const plural = (n: number, word: string, many = `${word}s`): string =>
  `${n} ${n === 1 ? word : many}`

export function joined(words: string[]): string {
  return words.length <= 1
    ? (words[0] ?? "")
    : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`
}

/** `3 h 10 min`, `48 min`, `under a minute`. */
export function spent(ms: number): string {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return "under a minute"
  return minutes >= 60
    ? `${Math.floor(minutes / 60)} h ${minutes % 60} min`.replace(" 0 min", "")
    : `${minutes} min`
}

/** `models.<agent>.helpers: session` runs helper work in the build session itself. */
export const SOLO_WHO = "the build session itself · QualityLayer helpers: This session"

/**
 * Why the second opinion did not read the change, in the words the person can act on: this task
 * said no, Settings switched it off (and what would have made it run), or the change is not risky.
 */
export function secondOpinionOffWhy(input: {
  enabled: boolean
  taskOff: boolean
  reasons: string[]
}): string {
  if (input.taskOff) return "Not run: this task asked for no second opinion."
  if (!input.enabled) {
    return input.reasons.length > 0
      ? `Not run: Second opinion is off in Settings, though it would run here because ${joined(input.reasons)}; say "get a second opinion" to have one.`
      : "Not run: Second opinion is off in Settings."
  }
  return "Not run: the change is not risky, and Second opinion on Automatic runs only on a risky change."
}

function checkOutcome(record: CheckRecord): string {
  if (record.notRun !== undefined) return `failed: ${record.notRun}`
  return record.exit === null ? "stopped at the time limit" : `exit ${record.exit}`
}

/** The grammar `qualitylayer check` records in the build's own *Checks*, so the judge cites either. */
export function formatCheckLines(checkRows: readonly CheckRecord[]): string[] {
  return checkRows.map((r) => {
    const duration = r.ms !== undefined ? ` · ${Math.round(r.ms / 100) / 10}s` : ""
    const reused = r.reused === true ? " · reused" : ""
    return `- ${r.scope} · ${r.revision} · \`${r.command}\` · ${checkOutcome(r)}${duration}${reused}`
  })
}

/** The kinds of verdict that prove a Done means point; any other failing one is a finding. */
const POINT_KINDS = new Set(["done", "acceptance"])

type Round = Pick<BuildLog["verification"][number], "verdicts">

/** What a round left failing: verdicts on the points, and findings on the change itself. */
function openVerdicts(run: Round): { points: number; findings: number } {
  const open = run.verdicts.filter((v) => v.verdict === "FAIL" || v.verdict === "MISSING")
  const points = open.filter((v) => POINT_KINDS.has(v.kind)).length
  return { points, findings: open.length - points }
}

// The Plan's points are counted as "Done means", the same words as the Plan's heading.
export const pointsWord = (n: number): string => `${n} Done means`

/** The points a round proved, and the findings it failed on beside them. */
export function provenFacts(
  run: Round,
  proof: { proofPassed: number; proofJudged: number },
): string[] {
  const { findings } = openVerdicts(run)
  return [
    `${proof.proofPassed} of ${pointsWord(proof.proofJudged)} proven`,
    ...(findings > 0 ? [plural(findings, "finding")] : []),
  ]
}

/** Each judge run in the record as one fix-round summary line. */
export function formatFixRounds(runs: BuildLog["verification"]): string[] {
  return runs.map((run) => {
    const { points, findings } = openVerdicts(run)
    let status = "being checked"
    if (run.result === "pass") status = "everything checked passed"
    else if (run.result === "fail") {
      const open = [
        ...(points > 0 || findings === 0 ? [plural(points, "point")] : []),
        ...(findings > 0 ? [plural(findings, "finding")] : []),
      ]
      status = `${joined(open)} still open`
    }
    return `- Round ${run.n} · ${status}`
  })
}
