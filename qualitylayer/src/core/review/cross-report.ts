// The review file of a single reviewer: its answer, or what stood in the way, under a heading.

import { REVIEW_EFFORT } from "./cross-command.ts"
import { minutesText } from "./cross-env.ts"
import type { Attempt } from "./cross-runner.ts"
import { isStagePoint, type ReviewPoint } from "./cross-step.ts"

function formatAttemptFailure(a: Attempt): string {
  // It answered, and the answer is no review: its words say why.
  if (a.outcome.code === 0 && a.answer !== "")
    return `The review did not complete: ${a.reason}. What ${a.step.name} said:\n\n${a.answer}`
  const tail = (a.outcome.stderr || a.outcome.stdout.join("\n"))
    .trim()
    .split("\n")
    .slice(-20)
    .join("\n")
  return `The review did not complete (exit ${a.outcome.code}). What ${a.step.name} reported:\n\n\`\`\`\n${tail}\n\`\`\``
}

export function formatSingleBody(
  point: ReviewPoint,
  attempts: readonly Attempt[],
  hardStop: number,
): { heading: string; body: string; verdict: string | null } {
  const last = attempts[attempts.length - 1] as Attempt
  const earlier = attempts[0] as Attempt
  const { step, outcome, answer, good } = last
  const verdict = good ? (answer.match(/^(APPROVE|REVISE[^\n]*|BLOCK[^\n]*)/m)?.[1] ?? null) : null
  const label = isStagePoint(point)
    ? "Stage"
    : point === "verify"
      ? "Verification"
      : point[0]?.toUpperCase() + point.slice(1)
  const heading = `# ${label} review by ${step.name} (${step.model} · ${step.effort ?? REVIEW_EFFORT})`
  const lead =
    attempts.length > 1 && (good || outcome.timedOut)
      ? `The first review, by ${earlier.step.name}, could not run (${earlier.reason}); ${step.name} read it instead.\n\n`
      : ""
  const timeoutTail = answer !== "" ? `\n\nWhat ${step.name} had said:\n\n${answer}` : ""
  const body = outcome.timedOut
    ? `${lead}The review timed out after ${minutesText(hardStop)}, no findings.${timeoutTail}`
    : good
      ? `${lead}${answer}`
      : attempts.map(formatAttemptFailure).join("\n\n")
  return { heading, body, verdict }
}
