// Hands a stage's open reviews to fresh reviewers, the way `verify judge` hands out Verify's: one
// helper per review with its brief and an assignment its verdict is recorded under. The agent starts
// them with its own subagents.

import { randomUUID } from "node:crypto"
import { basename, join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import type {
  FactoryReviewAssignment,
  FactoryReviewDef,
  FactoryStageDef,
  ResolvedFactoryRun,
  StageAttemptRecord,
} from "../../factory-contracts.ts"
import {
  briefDocuments,
  briefProgressSection,
  briefRules,
  briefText,
  type Helper,
  salt,
} from "../briefs.ts"
import { readerPackage } from "../build-package.ts"
import { taskDiffCommand } from "../git/task-change.ts"
import { shellQuote } from "../shell.ts"
import type { Task } from "../task/store.ts"
import { computeCandidateProofDigest } from "./candidate-digest.ts"
import { foundBlock } from "./found-block.ts"
import {
  keepOnAttempt,
  type ReviewStanding,
  reviewLabel,
  type StageChange,
  stageChange,
  stageReviews,
} from "./stage-reviews.ts"
import { workerText } from "./stage-text.ts"

/** What a review looks for when the factory gives it no words of its own. */
const KIND_QUESTION: Partial<Record<FactoryReviewDef["kind"], string>> = {
  security: "Security problems this change opens: who can reach them, and what they would get.",
  design: "Whether the changed screens match the Plan and hold up in every state they show.",
}
const ANY_QUESTION =
  "Bugs and regressions this change causes, and tests that would pass without it."

function questionOf(run: ResolvedFactoryRun, review: FactoryReviewDef): string {
  const own = [workerText(run, review.worker)]
  for (const key of [review.component, review.briefFile])
    if (key) own.push(run.pinnedTexts?.[key]?.trim() ?? "")
  return own.filter(Boolean).join("\n\n") || (KIND_QUESTION[review.kind] ?? ANY_QUESTION)
}

/** What the last round of this review found, for the reviewer that reads the fix. */
function earlierFindings(run: ResolvedFactoryRun, reviewId: string): string {
  const record = run.attempts
    .flatMap((attempt) => attempt.checkRecords ?? [])
    .findLast((r) => r.point === "review" && r.stepId === reviewId && r.outcome === "failed")
  if (!record) return ""
  return `## Found in the last round\n\nThe build fixed these since. Check each fix, and what it changed.\n\n${foundBlock([record])}`
}

function recordSection(task: Task, id: string): string {
  const verdict = `qualitylayer verdict ${id} review`
  const own = `--task ${task.slug}`
  return [
    "## Record your verdict",
    `One command per finding, as you confirm it:\n\n\`${verdict} fail "<critical|high|medium|low> <file>:<line> <what triggers it and what goes wrong>" ${own}\``,
    `With nothing that has to be fixed:\n\n\`${verdict} pass "<what you read and checked>" ${own}\``,
    `Then finish, always:\n\n\`qualitylayer verdict finish ${id} ${own}\``,
  ].join("\n\n")
}

async function reviewerBrief(
  ctx: Ctx,
  task: Task,
  run: ResolvedFactoryRun,
  given: { review: FactoryReviewDef; id: string; progress: string; change: StageChange },
): Promise<string> {
  const { review, id, progress, change } = given
  const diff = await taskDiffCommand(ctx, task, shellQuote(change.base))
  const writes =
    review.writes === "tests-and-docs"
      ? "\n\nThis review may also add or correct tests and documentation, and nothing else."
      : ""
  return [
    briefText("stage-review"),
    `## What to look for\n\n${reviewLabel(review)}: ${questionOf(run, review)}${writes}`,
    ...briefDocuments(await readerPackage(ctx, "review", task)),
    `## Your change\n\nThe repository is \`${task.repoRoot}\`. The change is \`${diff}\`, and any untracked file that command does not leave out. It touches ${change.files.length} ${change.files.length === 1 ? "file" : "files"}.`,
    earlierFindings(run, review.id),
    recordSection(task, id),
    briefProgressSection(progress, "each part of the review", task.slug),
    briefRules({ next: true }),
  ]
    .filter((part) => part !== "")
    .join("\n\n")
}

/** The model this factory's reviewer runs on, when it is one the working agent can start. */
function modelOf(run: ResolvedFactoryRun, review: FactoryReviewDef, agent: string | null) {
  const binding = review.worker ? run.bindings[review.worker] : undefined
  return binding?.resolvedAgent && binding.resolvedAgent === agent && binding.resolvedModel
    ? { model: binding.resolvedModel }
    : {}
}

export type ReviewHandout = { helpers: Helper[]; standing: ReviewStanding[] }

/**
 * The reviewers this stage still needs, assigned and with their briefs. Asked again on the same code
 * it hands out the same ones: a reviewer that stopped starts again from the same brief.
 */
export async function handOutReviews(
  ctx: Ctx,
  task: Task,
  at: { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord },
  wanted: (review: FactoryReviewDef) => boolean = () => true,
): Promise<ReviewHandout> {
  const { run, stage, attempt } = at
  const change = await stageChange(ctx, task)
  const digest = (await computeCandidateProofDigest(ctx, task.repoRoot)).combinedDigest
  const standing = stageReviews(run, task, stage, attempt, { files: change.files, digest }).filter(
    (each) => wanted(each.review),
  )
  const briefs = ctx.managedBriefsDir ?? join(task.runtimeDir, "briefs")
  const fresh: FactoryReviewAssignment[] = []
  const helpers: Helper[] = []
  for (const { review, state, assignment } of standing) {
    if (state === "settled") continue
    const progress = assignment
      ? basename(assignment.briefFile.replaceAll("\\", "/"), ".md")
      : `review-${attempt.visit}-${review.id.replace(/[^A-Za-z0-9-]/g, "-").slice(0, 32)}-${salt(ctx)}`
    const id = assignment?.id ?? randomUUID()
    if (!assignment)
      fresh.push({
        id,
        reviewId: review.id,
        briefFile: join(briefs, `${progress}.md`),
        candidateDigest: digest,
        at: ctx.clock.now(),
      })
    helpers.push({
      role: "stage-review",
      id: progress,
      when: "start",
      ...modelOf(run, review, run.bindings[stage.worker]?.resolvedAgent ?? null),
      brief: await reviewerBrief(ctx, task, run, { review, id, progress, change }),
      fallback: `Do this review yourself under the brief's rules, and finish it with \`--judge "build session, no helpers available"\`.`,
    })
  }
  if (fresh.length > 0) {
    // The page says at once which reviews this change does not need.
    const idle = standing.flatMap(({ record }) =>
      record?.outcome === "not-needed" ? [record] : [],
    )
    const kept = await keepOnAttempt(ctx, task, attempt.attemptId, {
      reviewAssignments: fresh,
      records: idle,
    })
    if (!kept.ok) throw new Error(kept.error.message)
  }
  return { helpers, standing }
}
