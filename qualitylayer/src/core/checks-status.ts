// Check gap evaluation for current source inputs.

import type { Ctx } from "../ctx.ts"
import { readCheckRecords } from "./check-receipts.ts"
import { commandsFor } from "./checks-commands.ts"
import { checkKeys } from "./checks-keys.ts"
import type { CheckRecord } from "./checks-runner.ts"
import { agentFileOf } from "./docs/names.ts"
import { buildRevision } from "./gate/revision.ts"
import { skippedRequiredRuns } from "./required-skips.ts"
import { hasReviewCandidate, selectedReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"

export { checksRanSinceAsked, noteChecksAsked, verifiedTasks } from "./checks-asked.ts"

function recordOutcomeGap(
  name: string,
  last: CheckRecord | undefined,
  command: string,
  skipped: readonly string[],
  readyForReview: boolean,
): string | null {
  if (last === undefined) return `${name} has not run on this task yet.`
  if (!last.ran) return `${name} was not run by QualityLayer.`
  if (last.notRun && !skipped.includes(command))
    return `${name} ran but did none of its work: ${last.notRun}.`
  const stoppedUnexplained =
    last.exit === null && !(readyForReview && last.timedOut && last.timeoutMs)
  if (stoppedUnexplained) return `${name} stopped without an exit result.`
  return !readyForReview && (last.exit !== 0 || last.timedOut) ? `${name} did not pass.` : null
}

async function freshnessGap(
  ctx: Ctx,
  task: Task,
  params: { name: string; command: string; last: CheckRecord; readyForReview: boolean },
): Promise<string | null> {
  const { name, command, last, readyForReview } = params
  if (!last.key) {
    if (!readyForReview)
      return `${name} ran while its own files changed, so its result carries no key.`
    return last.revision !== (await buildRevision(ctx, task).catch(() => null))
      ? `the build's code changed after ${name} last ran.`
      : null
  }
  const current = await checkKeys(ctx, task, command)
  if (current === null) return `the inputs of ${name} cannot be read now.`
  const stale =
    last.inputs === undefined ? current.key !== last.key : current.inputs !== last.inputs
  return stale ? `the source changed after ${name} last ran.` : null
}

/** The one gap a rerun cannot close: the check has to be named first, which is the agent's to do. */
const NO_PROJECT_CHECK =
  `the Plan names no project check to run. Name one in backticks after \`**Project checks:**\` in ${agentFileOf("plan")}, ` +
  'record it with `qualitylayer plan amend --by agent --note "<why>"`, then run `qualitylayer verify --json`.'

async function commandGap(
  ctx: Ctx,
  task: Task,
  params: {
    command: string
    approved: string[] | null
    runs: readonly CheckRecord[]
    skipped: readonly string[]
    readyForReview: boolean
  },
): Promise<string | null> {
  const { command, approved, runs, skipped, readyForReview } = params
  const name = `\`${command}\``
  if (!approved?.includes(command))
    return `${name} changed after the Plan was approved, so QualityLayer does not run it.`
  const last = runs.filter((r) => r.command === command).at(-1)
  const outcome = recordOutcomeGap(name, last, command, skipped, readyForReview)
  if (outcome !== null || last === undefined) return outcome
  return freshnessGap(ctx, task, { name, command, last, readyForReview })
}

/**
 * What keeps the approved project checks from standing for the current source, in words, or null
 * when they stand.
 */
async function checksGapOf(ctx: Ctx, task: Task, readyForReview: boolean): Promise<string | null> {
  let recoveryRevision: string | undefined
  if (task.stage === "verify" && (await hasReviewCandidate(ctx, task))) {
    const candidate = await selectedReviewCandidate(ctx, task).catch(() => null)
    if (!candidate) return "the selected review commit changed. Choose its current worktree commit."
    task = { ...task, repoRoot: candidate.choice.checkout }
    recoveryRevision = await buildRevision(ctx, task)
  }
  const found = await commandsFor(ctx, task, { kind: "all" })
  if (!found.ok) return found.error.message
  if (found.data.now.length === 0) return NO_PROJECT_CHECK
  const runs = (await readCheckRecords(ctx, task)).filter(
    (r) => r.scope === "all" && (recoveryRevision === undefined || r.revision === recoveryRevision),
  )
  const skipped =
    readyForReview && recoveryRevision === undefined ? await skippedRequiredRuns(ctx, task) : []
  for (const command of found.data.now) {
    const gap = await commandGap(ctx, task, {
      command,
      approved: found.data.approved,
      runs,
      skipped,
      readyForReview,
    })
    if (gap !== null) return gap
  }
  return null
}

const checksSatisfied = async (ctx: Ctx, task: Task, readyForReview: boolean) =>
  (await checksGapOf(ctx, task, readyForReview)) === null

/** Why no project check stands for the current source (null when they do), for the reply that asks for them. */
export const checksGap = (ctx: Ctx, task: Task) => checksGapOf(ctx, task, true)

/** Actual approved project checks with passing proof for the current inputs. */
export function allChecksPassed(ctx: Ctx, task: Task): Promise<boolean> {
  return checksSatisfied(ctx, task, false)
}

/** Every approved project check ran on the current inputs; a red one goes to the judge as evidence. */
export function checksReadyForReview(ctx: Ctx, task: Task): Promise<boolean> {
  return checksSatisfied(ctx, task, true)
}
