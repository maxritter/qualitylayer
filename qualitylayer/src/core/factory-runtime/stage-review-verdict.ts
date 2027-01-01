// `qualitylayer verdict <assignment>` for a review a factory's stage handed out: the reviewer's own
// words become that review's record on the stage.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  FindingSeverity,
  QlCheckFinding,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { AGENT_NAMES } from "../agents/ids.ts"
import { entriesOf, NO_VERDICT, readAnswer } from "../done/answer.ts"
import { keepLines } from "../done/reviews-record.ts"
import { endReview } from "../review/cross-runs.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { blockingFindings } from "./blocking-findings.ts"
import { outsideRun } from "./stage-review-outside.ts"
import { keepOnAttempt, reviewLabel, reviewName, reviewRecord } from "./stage-reviews.ts"
import { pinnedRunOf } from "./stage-text.ts"

type Assigned = {
  assignment: FactoryReviewAssignment
  attempt: StageAttemptRecord
  review: FactoryReviewDef
  /** The stage still runs: its reviews are still read. */
  open: boolean
  /** The agent this review was meant for, where another one reads in its place. */
  insteadOf?: string
}

/** A review named after an agent never reads as that agent's when it gave no answer. */
function placeTaken(run: ResolvedFactoryRun, review: FactoryReviewDef, by: string | undefined) {
  const agentOf = (worker: string | undefined) => run.bindings[worker ?? ""]?.resolvedAgent
  const meant = agentOf(review.worker)
  const reader = by ?? agentOf(run.pinnedSpec.blueprint.foreman)
  return meant && reader && meant !== reader ? { insteadOf: AGENT_NAMES[meant] } : {}
}

/** The stage review an assignment names in this task's run; null when it names none. */
export async function assignedReview(ctx: Ctx, task: Task, id: string): Promise<Assigned | null> {
  const run = await pinnedRunOf(ctx, task)
  for (const attempt of run?.attempts ?? []) {
    const assignment = attempt.reviewAssignments?.find((each) => each.id === id)
    const review = assignment && run?.pinnedSpec.reviews[assignment.reviewId]
    if (run && assignment && review) {
      const open = attempt.attemptId === run.executingAttemptId
      return { assignment, attempt, review, open, ...placeTaken(run, review, assignment.by) }
    }
  }
  return null
}

const answeredBy = (
  { point, stepId, candidateDigest, outcome }: ComponentCheckRecord,
  assignment: FactoryReviewAssignment,
): boolean =>
  point === "review" &&
  stepId === assignment.reviewId &&
  candidateDigest === assignment.candidateDigest &&
  (outcome === "passed" || outcome === "failed")

/**
 * The review `name` that nobody answered is on record as not run, on this code, with the reason. Another
 * agent that QualityLayer started for it is ended.
 */
export async function leaveStageReview(
  ctx: Ctx,
  task: Task,
  name: string,
  why: string,
): Promise<Result<unknown>> {
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((each) => each.attemptId === run.executingAttemptId)
  const assignment = attempt?.reviewAssignments?.find(
    (each) => reviewName(each) === `review:${name}`,
  )
  const review = assignment && run?.pinnedSpec.reviews[assignment.reviewId]
  if (!attempt || !assignment || !review)
    return err({
      code: "bad_args",
      message: `No review here is called ${JSON.stringify(name)}. \`qualitylayer done\` names who still reads, each with its id.`,
    })
  const reading = await outsideRun(ctx, task, assignment)
  if (reading?.state === "running") await endReview(ctx, task, reading, why)
  // It may have answered while it was being ended: read again, its answer counts.
  const now = await pinnedRunOf(ctx, task)
  const records = now?.attempts.flatMap(({ checkRecords = [] }) => checkRecords) ?? []
  if (records.some((record) => answeredBy(record, assignment)))
    return err({
      code: "bad_args",
      message: `${reviewLabel(review)} has answered, so its findings are settled one by one, each by its id.`,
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
  const words = said.slice(place?.[0].length ?? 0).trim() || entry.text
  return {
    id: `finding-${index + 1}`,
    file: place?.[1] ?? null,
    startLine: line,
    endLine: line,
    severity: (severity?.[1]?.toLowerCase() as FindingSeverity | undefined) ?? "high",
    classification: "unambiguous",
    message: words,
  }
}

/** The review's record from its reviewer's lines: only a blocking finding fails it. */
function recordFrom(
  { review, assignment, insteadOf }: Assigned,
  entries: readonly VerdictEntry[],
  now: number,
  by: string | undefined,
): ComponentCheckRecord {
  const findings = entries
    .filter((entry) => entry.verdict === "fail")
    .map((entry, index) => findingOf(entry, index))
  const blocking = blockingFindings(review, findings).length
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
    ...(insteadOf ? { insteadOf } : {}),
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
  if (!answer.verdict) return err({ code: "bad_args", message: NO_VERDICT })
  const entries = entriesOf(answer, at)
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
