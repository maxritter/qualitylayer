// What a factory adds to Verify: its check suite and its extra reviews. Standard's Verify keeps its
// own checks, reviewer and gate; this runs beside them, and the page turns to the person once both
// are settled. Code review is the reviewer Verify always has, with the factory's words in its brief.

import { type Ctx, ok, type Result } from "../../ctx.ts"
import {
  type ComponentCheckRecord,
  type FactoryReviewDef,
  type FactoryStageDef,
  type ResolvedFactoryRun,
  STANDARD_FACTORY_ID,
  type StageAttemptRecord,
} from "../../factory-contracts.ts"
import type { Helper } from "../briefs.ts"
import { leftNow } from "../done/left-open.ts"
import { readEnvironment } from "../environment/state.ts"
import { withoutSection } from "../environment/words.ts"
import { besideDigest } from "../git/beside.ts"
import type { OpenItem } from "../open-items.ts"
import { quotedBlock } from "../quoted.ts"
import type { Task } from "../task/store.ts"
import type { DeterministicVerifyReport } from "../verify-deterministic.ts"
import { taskCandidate } from "./candidate-digest.ts"
import { changedLine, foundBlock, recordLines } from "./found-block.ts"
import { holdsWork } from "./settled.ts"
import { environmentForReviews, whatFailed } from "./stage-environment.ts"
import { holdsStage } from "./stage-findings.ts"
import { needsEnvironment } from "./stage-map.ts"
import { handOutReviews } from "./stage-review-handout.ts"
import { stageNow } from "./stage-review-since.ts"
import { modeOf, reviewLabel, stageChange, stageReviews } from "./stage-reviews.ts"
import { keepSuite, runStageSuite, suiteInputs, suiteOnRun } from "./stage-suite.ts"
import { pinnedRunOf, workerText } from "./stage-text.ts"
import type { SuiteRunResult } from "./suite-runner.ts"

type VerifyStage = { run: ResolvedFactoryRun; stage: FactoryStageDef; attempt: StageAttemptRecord }

/** The factory's Verify stage while it is at work and adds something; null otherwise. */
async function verifyStage(ctx: Ctx, task: Task): Promise<VerifyStage | null> {
  if (task.stage !== "verify") return null
  const run = await pinnedRunOf(ctx, task)
  const attempt = run?.attempts.find((each) => each.attemptId === run.executingAttemptId)
  const stage = attempt ? run?.pinnedSpec.blueprint.stages[attempt.stageId] : undefined
  // Standard's Verify is the whole of it: it adds nothing to itself.
  if (!run || !attempt || run.factoryId === STANDARD_FACTORY_ID) return null
  if (stage?.surface !== "verify") return null
  return stage.suite || stage.parallel?.length || stage.needs ? { run, stage, attempt } : null
}

/** Verify's own reviewer reads the code, and its second opinion is the one Settings start. */
const VERIFY_OWNS = new Set<FactoryReviewDef["kind"]>(["code", "independent", "second-opinion"])

/**
 * A review the factory adds beside Verify's own. Verify decides an Auto security review itself, by
 * the trust boundary in the Plan; one the factory always asks for is added when Verify starts none.
 */
const added =
  (run: ResolvedFactoryRun, securityRuns: boolean) =>
  (review: FactoryReviewDef): boolean => {
    if (review.kind !== "security") return !VERIFY_OWNS.has(review.kind)
    return !securityRuns && (modeOf(run, review) !== "auto" || review.when !== undefined)
  }

export type VerifySuite = Pick<SuiteRunResult, "fact"> & {
  label: string
  checks: { check: string; outcome: ComponentCheckRecord["outcome"] }[]
  /** What the checks that did not pass said, quoted as data. */
  found?: string
}

/** `done` in a factory's Verify: its suite too, on the report just made. */
export async function runVerifySuite(
  ctx: Ctx,
  task: Task,
  report: DeterministicVerifyReport,
): Promise<Result<VerifySuite | null>> {
  const at = await verifyStage(ctx, task)
  const suite = at?.run.pinnedSpec.suites[at.stage.suite ?? ""]
  if (!at || !suite) return ok(null)
  // What an earlier stage proved in this very checkout (five soak runs, say) is not run again.
  const { digest: candidate } = await taskCandidate(ctx, task)
  const inputs = await suiteInputs(ctx, task, at.run, at.stage)
  const on = { digest: candidate.combinedDigest, inputs, beside: await besideDigest(ctx, task) }
  const { suite: proven } = await suiteOnRun(ctx, task, at, on)
  const ran =
    proven?.fact === "suite.passed"
      ? { ...proven, candidate }
      : await runStageSuite(ctx, task, {
          run: at.run,
          stage: at.stage,
          change: await stageChange(ctx, task),
          report,
        })
  const kept = await keepSuite(ctx, task, at.attempt.attemptId, ran)
  if (!kept.ok) return kept
  const changed = "driftedFiles" in ran ? quotedBlock(changedLine(ran.driftedFiles)) : ""
  const open = ran.records.filter(({ outcome }) => outcome !== "passed" && outcome !== "not-needed")
  return ok({
    label: suite.label ?? at.stage.displayName,
    fact: ran.fact,
    checks: ran.records.map(({ stepId, outcome }) => ({ check: stepId, outcome })),
    ...(open.length > 0 || changed
      ? { found: [foundBlock(open), changed].filter(Boolean).join("\n") }
      : {}),
  })
}

/** The code's digest, or why Git cannot read the code now. */
const codeNow = (ctx: Ctx, task: Task): Promise<string | Error> =>
  taskCandidate(ctx, task).then(
    ({ digest }) => digest.combinedDigest,
    (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
  )

/** The reviewers `done` starts beside Verify's own; none while Git cannot read the code. */
export async function addedReviewers(
  ctx: Ctx,
  task: Task,
  securityRuns: boolean,
): Promise<{ reviewers: { helper: Helper; required: boolean }[]; moved: string[] }> {
  const at = await verifyStage(ctx, task)
  if (!at?.stage.parallel?.length || typeof (await codeNow(ctx, task)) !== "string")
    return { reviewers: [], moved: [] }
  const handed = await handOutReviews(ctx, task, at, added(at.run, securityRuns))
  const optional = new Set(
    handed.standing
      .filter(({ review }) => !review.required)
      .map(({ review }) => reviewLabel(review)),
  )
  const reviewers = handed.helpers.map((helper) => ({
    helper,
    required: !optional.has(helper.name ?? ""),
  }))
  return { reviewers, moved: handed.moved }
}

/** The factory's words for the reviews Verify runs itself, for the brief of the one named. */
export async function reviewFocus(
  ctx: Ctx,
  task: Task,
  kinds: readonly FactoryReviewDef["kind"][],
): Promise<string | null> {
  const at = await verifyStage(ctx, task)
  if (at === null) return null
  const reviews = (at.stage.parallel ?? [])
    .flatMap((id) => at.run.pinnedSpec.reviews[id] ?? [])
    .filter((review) => kinds.includes(review.kind))
  const looks = needsEnvironment(at.stage, reviews)
  const words = [focusOf(at.run, reviews), looks ? await productWords(ctx, task, at.run) : null]
  return words.filter(Boolean).join("\n\n") || null
}

/** The running product for a review Verify runs itself, which goes on without it where it must. */
async function productWords(ctx: Ctx, task: Task, run: ResolvedFactoryRun): Promise<string> {
  const { section, down = "" } = await environmentForReviews(ctx, task, run)
  return section ?? withoutSection(quotedBlock(down))
}

/** What did not start of the product this Verify needs, for the agent to mend or to leave; null when it runs. */
export async function productMissing(ctx: Ctx, task: Task): Promise<string | null> {
  const at = await verifyStage(ctx, task)
  const reviews = (at?.stage.parallel ?? []).map((id) => at?.run.pinnedSpec.reviews[id])
  if (!at || !needsEnvironment(at.stage, reviews)) return null
  return whatFailed(await readEnvironment(ctx, task.runtimeDir))
}

/** What a factory tells these reviews: their worker's words and their own brief. */
export function focusOf(
  run: ResolvedFactoryRun,
  reviews: readonly FactoryReviewDef[],
): string | null {
  const words = reviews
    .map((review) => [
      reviewLabel(review),
      workerText(run, review.worker),
      review.briefFile ? (run.pinnedTexts?.[review.briefFile] ?? "") : "",
    ])
    .flatMap(([label, ...texts]) => {
      const text = texts.filter(Boolean).join("\n\n")
      return text ? [`**${label}:** ${text}`] : []
    })
  return words.length > 0
    ? `## What this factory asks of the review\n\n${words.join("\n\n")}`
    : null
}

function item(id: string, source: OpenItem["source"], lead: string, words = ""): OpenItem {
  return {
    id: `factory:${id}`,
    source,
    text: [lead, words].filter(Boolean).join("\n"),
    ...(words ? { said: { lead, words } } : {}),
  }
}

async function openChecks(
  ctx: Ctx,
  task: Task,
  { run, stage }: VerifyStage,
  on: { digest: string; inputs: string },
  left: ReadonlyMap<unknown, unknown>,
): Promise<OpenItem[]> {
  const suite = run.pinnedSpec.suites[stage.suite ?? ""]
  if (!suite) return []
  const label = suite.label ?? "The factory's checks"
  const { suite: ran, changed } = await suiteOnRun(ctx, task, { run, stage }, on)
  if (!ran) {
    // A check that writes to its own input would never get a result that counts.
    const lead =
      changed.length === 0
        ? `${label} has no result on this code yet`
        : `${label} has no result on its input as it is now. If a check or test writes to that input, let the suite read a copy nothing else writes to`
    return [item(suite.id, "check", lead, changedLine(changed))]
  }
  if (ran.fact !== "suite.failed") return []
  // Verify settles the project checks itself, also one that cannot be fixed (done/missing.ts).
  const own = new Set(
    suite.steps
      .filter((step) => "use" in step && step.use === "project-checks")
      .map(({ id }) => id),
  )
  return ran.records
    .filter((record) => !own.has(record.stepId) && holdsWork(run, record, left))
    .map((record) =>
      item(
        `${suite.id}:${record.stepId}`,
        "check",
        `${label}: fix what ${record.stepId} found`,
        recordLines([record]),
      ),
    )
}

/** What the factory's Verify still waits for on the code as it is; a check not run is no item. */
export async function openFactoryItems(
  ctx: Ctx,
  task: Task,
  securityRuns: boolean,
): Promise<OpenItem[]> {
  const at = await verifyStage(ctx, task)
  if (!at) return []
  const digest = await codeNow(ctx, task)
  if (typeof digest !== "string") return [item("code", "check", digest.message)]
  const { change, since } = await stageNow(ctx, task, at.run)
  const { files } = change
  const wanted = added(at.run, securityRuns)
  const left = await leftNow(ctx, task)
  const reviews = stageReviews(at.run, at.stage, at.attempt, { files, digest, since })
    .filter(({ review }) => review.required && wanted(review))
    .flatMap(({ review, state, record }): OpenItem[] => {
      const label = reviewLabel(review)
      if (state !== "settled")
        return [item(review.id, "judge", `${label} has no verdict on this code yet`)]
      return record && holdsStage(review, record, left)
        ? [item(review.id, "judge", `${label} asks for a fix`, recordLines([record]))]
        : []
    })
  const inputs = await suiteInputs(ctx, task, at.run, at.stage)
  return [...(await openChecks(ctx, task, at, { digest, inputs }, left)), ...reviews]
}
