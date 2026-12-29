// `qualitylayer verdict <assignment> review …` and `verdict finish <assignment>` for a review a
// factory's stage handed out: the reviewer's own words become that review's record on the stage.

import { type Ctx, err, ok, type Result } from "../../ctx.ts"
import type {
  ComponentCheckRecord,
  FactoryReviewAssignment,
  FactoryReviewDef,
  FindingSeverity,
  QlCheckFinding,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import { severityMeetsThreshold } from "../factory/components/result.ts"
import type { Task } from "../task/store.ts"
import type { VerdictEntry } from "../verdicts.ts"
import { readAllVerdictEntries, verdictsDir, verdictsPath } from "../verdicts-read.ts"
import { refuseLine, unansweredRefusals } from "../verdicts-refused.ts"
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

const bad = (message: string) => err({ code: "bad_args", message })

function closed({ open, review }: Assigned): Result<never> | null {
  return open
    ? null
    : bad(
        `The stage that asked for ${reviewLabel(review)} has ended; nothing is recorded. Stop here.`,
      )
}

/** One line of a stage review: `fail` for a finding, `pass` when nothing has to be fixed, or a note. */
export async function recordReviewLine(
  ctx: Ctx,
  task: Task,
  assigned: Assigned,
  line: { item: string; verdict: string; text: string },
): Promise<Result<unknown>> {
  const refused = closed(assigned)
  if (refused) return refused
  const refuse = (reason: string) =>
    refuseLine(ctx, task, { ...line, assignment: assigned.assignment.id }, reason)
  const verdict = line.verdict.toLowerCase()
  if (line.item.trim().toLowerCase() !== "review" || !["pass", "fail", "note"].includes(verdict))
    return refuse('This assignment is one review: use `review pass|fail|note "<text>"`.')
  const text = line.text.replace(/[\r\n\t]+/g, " ").trim()
  if (text === "") return refuse("A verdict needs the evidence behind it, in words.")
  const entry = { at: ctx.clock.now(), item: "review", verdict, text } as VerdictEntry
  await ctx.fs.mkdir(verdictsDir(task))
  await ctx.fs.append(verdictsPath(task, assigned.assignment.id), `${JSON.stringify(entry)}\n`)
  // Its record is on the stage already: a finding sent after `verdict finish` goes into it at once.
  const { attempt, assignment, review } = assigned
  const finished = attempt.checkRecords?.some(
    (kept) => kept.stepId === review.id && kept.candidateDigest === assignment.candidateDigest,
  )
  if (finished && verdict === "fail") return finishReview(ctx, task, assigned)
  return ok({
    recorded: true,
    ...entry,
    then_do: `qualitylayer verdict finish ${assigned.assignment.id} --task ${task.slug}`,
  })
}

/** The reviewer is done: its lines become the review's record on the stage. */
export async function finishReview(
  ctx: Ctx,
  task: Task,
  assigned: Assigned,
  by?: string,
): Promise<Result<unknown>> {
  const refused = closed(assigned)
  if (refused) return refused
  const { assignment, attempt, review } = assigned
  const entries = await readAllVerdictEntries(ctx, task, assignment.id)
  const refusals = await unansweredRefusals(ctx, task, assignment.id, entries, { items: "review" })
  if (refusals !== null) return refusals
  if (!entries.some((entry) => entry.verdict === "pass" || entry.verdict === "fail"))
    return bad(
      `Record the verdict first: \`qualitylayer verdict ${assignment.id} review pass|fail "<text>" --task ${task.slug}\`.`,
    )
  const record = recordFrom(assigned, entries, ctx.clock.now(), by)
  const kept = await keepOnAttempt(ctx, task, attempt.attemptId, { records: [record] })
  return kept.ok
    ? ok({
        finished: true,
        review: reviewLabel(review),
        outcome: record.outcome,
        message: record.summary,
      })
    : kept
}
