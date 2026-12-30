// `qualitylayer verdict <assignment>` for a review a factory's stage handed out: the reviewer's own
// words become that review's record on the stage.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  FindingSeverity,
  QlCheckFinding,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { entriesOf, readAnswer } from "../done/answer.ts"
import { keepLines } from "../done/reviews-record.ts"
import { severityMeetsThreshold } from "../factory/components/result.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { keepOnAttempt, reviewLabel, reviewRecord } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

type Assigned = {
  assignment: FactoryReviewAssignment
  attempt: StageAttemptRecord
  review: FactoryReviewDef
  /** The stage still runs: its reviews are still read. */
  open: boolean
}

/** The stage review an assignment names in this task's run; null when it names none. */
export async function assignedReview(ctx: Ctx, task: Task, id: string): Promise<Assigned | null> {
  const run = await pinnedRunOf(ctx, task)
  for (const attempt of run?.attempts ?? []) {
    const assignment = attempt.reviewAssignments?.find((each) => each.id === id)
    const review = assignment && run?.pinnedSpec.reviews[assignment.reviewId]
    if (assignment && review)
      return { assignment, attempt, review, open: attempt.attemptId === run?.executingAttemptId }
  }
  return null
}

/** The review whose helper `name` never answered is on record as not run, on this code, with the reason. */
export async function leaveStageReview(
  ctx: Ctx,
  task: Task,
  name: string,
  why: string,
): Promise<Result<unknown>> {
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((each) => each.attemptId === run.executingAttemptId)
  const assignment = attempt?.reviewAssignments?.find(
    ({ briefFile, by }) => !by && briefFile.replaceAll("\\", "/").endsWith(`/${name}.md`),
  )
  const review = assignment && run?.pinnedSpec.reviews[assignment.reviewId]
  if (!attempt || !assignment || !review)
    return err({
      code: "bad_args",
      message: `No review here is called ${JSON.stringify(name)}. \`qualitylayer done\` names who still reads, each with its id.`,
    })
  const record = { ...reviewRecord(review, assignment.candidateDigest), reason: why }
  return keepOnAttempt(ctx, task, attempt.attemptId, { records: [record] })
}

const SEVERITY = /^(critical|high|medium|low|info)\b[\s:·-]*/i
const PLACE = /^`?([^\s:`]+):(\d+)`?[\s:·-]*/

/** `high src/a.ts:12 what goes wrong` as a finding; a line without a severity counts as high. */
function findingOf(entry: VerdictEntry, index: number): QlCheckFinding {
  const severity = SEVERITY.exec(entry.text)
  const said = severity ? entry.text.slice(severity[0].length) : entry.text
  const place = severity ? PLACE.exec(said) : null
  const line = place ? Number(place[2]) : null
  return {
    id: `finding-${index + 1}`,
    file: place?.[1] ?? null,
    startLine: line,
    endLine: line,
    severity: (severity?.[1]?.toLowerCase() as FindingSeverity | undefined) ?? "high",
    classification: "unambiguous",
    message: (said.slice(place?.[0].length ?? 0).trim() || entry.text).slice(0, 1000),
  }
}

const lowest = (severities: readonly FindingSeverity[]): FindingSeverity =>
  (["info", "low", "medium", "high", "critical"] as const).find((s) => severities.includes(s)) ??
  "high"

/** The review's record from its reviewer's lines: only a blocking finding fails it. */
function recordFrom(
  { review, assignment }: Assigned,
  entries: readonly VerdictEntry[],
  now: number,
  by: string | undefined,
): ComponentCheckRecord {
  const findings = entries
    .filter((entry) => entry.verdict === "fail")
    .map((entry, index) => findingOf(entry, index))
  const threshold = lowest(review.blockingSeverities ?? ["high"])
  const blocking = findings.filter((f) => severityMeetsThreshold(f.severity, threshold)).length
  const said = entries.filter((entry) => entry.verdict !== "fail").map((entry) => entry.text)
  const sameFamily = !assignment.by && review.familyConstraint === "different-family"
  const reason = [
    ...(by ? [`Reviewed by: ${by}.`] : []),
    ...(assignment.ranOn ? [`The product ran on ${assignment.ranOn}.`] : []),
    ...(sameFamily ? ["Read by the working agent's own model family."] : []),
    ...said,
  ].join(" ")
  return {
    ...reviewRecord(review, assignment.candidateDigest),
    outcome: blocking > 0 ? "failed" : "passed",
    summary:
      findings.length === 0
        ? "No findings"
        : `${findings.length} ${findings.length === 1 ? "finding" : "findings"}${blocking > 0 ? "" : ", none blocks"}`,
    ...(reason ? { reason } : {}),
    durationMs: Math.max(0, now - assignment.at),
    findings,
  }
}

/** The reviewer's answer becomes the review's record on the stage. */
export async function handInStageReview(
  ctx: Ctx,
  task: Task,
  assigned: Assigned,
  text: string,
  by?: string,
): Promise<Result<unknown>> {
  const { assignment, attempt, review, open } = assigned
  if (!open)
    return err({
      code: "bad_args",
      message: `The stage that asked for ${reviewLabel(review)} has ended; nothing is recorded. Stop here.`,
    })
  const at = ctx.clock.now()
  const answer = readAnswer(text, [])
  // It says neither what it found nor that it found nothing: the session reads all of it.
  const entries: VerdictEntry[] = answer.readable
    ? entriesOf(answer, at)
    : [{ at, item: "review", verdict: "fail", text: text.replace(/\s+/g, " ").trim() }]
  await keepLines(ctx, task, assignment.id, entries)
  const record = recordFrom(assigned, entries, at, by)
  const kept = await keepOnAttempt(ctx, task, attempt.attemptId, { records: [record] })
  if (!kept.ok) return kept
  return ok({
    recorded: true,
    review: reviewLabel(review),
    outcome: record.outcome,
    message: "Recorded. Say in two sentences what you found, and stop.",
  })
}
