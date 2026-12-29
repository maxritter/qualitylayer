// Verification stamping, moved-tree handling, head warnings and validation errors.

import { join } from "node:path"
import type { Ctx, ValidationError } from "../ctx.ts"
import {
  type Iteration,
  implementAgentsPath,
  lastIteration,
  readBuildRecord,
  stampRevision,
  verifyLogPath,
} from "./docs/build-log.ts"
import type { Outline } from "./docs/outline.ts"
import { verr } from "./docs/rules/types.ts"
import {
  acceptanceBasis,
  citedFiles,
  evidenceResolves,
  isEvidencePath,
  verdictsComplete,
} from "./docs/rules/verify-rules.ts"
import { buildRevision } from "./gate/revision.ts"
import { assignedPlan } from "./judge-records.ts"
import { movedSince, recordMoved } from "./moved.ts"
import { recheckOf, roundAssignment } from "./recheck.ts"
import { hasReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"
import { lateFindingErrors } from "./verdicts-refused.ts"
import { readAssignment, staleInputs } from "./verification-receipt.ts"
import { assignmentCurrent } from "./verification-standing.ts"
import { type Assignment, codeDiffCode, EMPTY_OUTLINE } from "./verification-types.ts"

/**
 * A judge names its assignment and copies no hash: the iteration, or each judge's part, that holds
 * the current assignment and no revision is stamped with the revision the assignment was handed
 * out at. Returns whether it stamped any.
 */
export async function stampVerification(
  ctx: Ctx,
  task: Task,
  iteration: Iteration,
  assignment: Assignment,
): Promise<boolean> {
  const unstamped = (
    iteration.parts ?? [
      { line: iteration.line, assignment: iteration.assignment, revision: iteration.revision },
    ]
  ).filter((part) => part.assignment === assignment.id && part.revision === undefined)
  if (unstamped.length === 0) return false
  let record = await ctx.fs.readFile(verifyLogPath(task))
  // Insert from the end so a stamp cannot shift another part's original line.
  for (const part of unstamped.toSorted((a, b) => b.line - a.line))
    record = stampRevision(record, part.line, assignment.revision)
  await ctx.fs.writeFile(verifyLogPath(task), record)
  return true
}

function isCurrentIteration(
  assignment: Assignment | null,
  iteration: Iteration,
  taskIterations: number,
): assignment is Assignment {
  if (assignment === null || iteration.n !== taskIterations + 1) return false
  return (
    assignment.id === iteration.assignment &&
    assignment.revision === iteration.revision &&
    assignment.iteration === iteration.n
  )
}

/**
 * A judge's record faithful to its assignment, read after the tree moved: nothing refuses it for
 * that. Keep the assigned revision: a changed tree was never judged by this record. What changed
 * is listed in the build log. A record that copied no revision is stamped first.
 */
export async function acceptMovedVerification(
  ctx: Ctx,
  task: Task,
  outline: Outline | null,
  recorded: Iteration,
): Promise<boolean> {
  const assignment = await readAssignment(ctx, task)
  const stamped = assignment !== null && (await stampVerification(ctx, task, recorded, assignment))
  const iteration = stamped
    ? (lastIteration(await readBuildRecord(ctx, task)) ?? recorded)
    : recorded
  if (
    isCurrentIteration(assignment, iteration, task.iterations) &&
    assignment.revision !== (await buildRevision(ctx, task))
  ) {
    const moved = await movedSince(ctx, task, outline, `verify-${assignment.id}`)
    // The note belongs to the Implement agents' file.
    await ctx.fs.writeFile(
      implementAgentsPath(task),
      await recordMoved(
        ctx,
        task,
        { iteration: iteration.n, ...moved },
        `verification round ${iteration.n}`,
        await ctx.fs.readFile(implementAgentsPath(task)),
      ),
    )
  }
  return stamped
}

export async function judgedHeadWarning(
  ctx: Ctx,
  task: Task,
  iteration: Iteration,
): Promise<string | null> {
  const assignment = await readAssignment(ctx, task)
  if (
    assignment === null ||
    assignment.id !== iteration.assignment ||
    assignment.head === undefined
  )
    return null
  const now = await ctx.git.run(task.repoRoot, ["rev-parse", "HEAD"])
  const head = now.stdout.trim()
  if (now.code !== 0 || head === assignment.head) return null
  // HEAD moved by other sessions' commits only: the task's own revision is the one judged.
  const sameBuild =
    assignment.revision !== undefined &&
    assignment.revision === (await buildRevision(ctx, task).catch(() => null))
  // The reviewer's added tests and docs, committed after it ruled, leave its verdicts standing.
  const onlyReviewerTests =
    assignment.combined === true &&
    (await codeDiffCode(ctx, task, assignment.head, head, { combined: true })) === 0
  if (sameBuild || onlyReviewerTests) return null
  return `HEAD is ${head}; iteration ${iteration.n} judged ${assignment.head}. Its verdicts cover that commit, not the later changes. Follow the returned phase. Recheck the affected production changes before the person's review; do not claim later changes were independently judged.`
}

async function assignmentMismatchErrors(
  ctx: Ctx,
  task: Task,
  iteration: Iteration,
  assignment: Assignment | null,
): Promise<ValidationError[]> {
  const out: ValidationError[] = []
  if (
    (await hasReviewCandidate(ctx, task)) &&
    (!assignment?.recovery || !(await assignmentCurrent(ctx, task, assignment)))
  ) {
    out.push(
      verr(
        iteration.line,
        "verification-current",
        "This judgement no longer matches the selected review candidate",
        "Open Verify and choose the current commit again. Earlier verdicts stay in their original records.",
      ),
    )
  }
  const wrongRevision =
    assignment !== null &&
    assignment.id === iteration.assignment &&
    iteration.revision !== undefined &&
    iteration.revision !== assignment.revision
  if (wrongRevision) {
    out.push(
      verr(
        iteration.line,
        "verification-revision",
        "This record names a different revision from its judge assignment",
        "Remove the copied Revision field; QualityLayer stamps the assigned revision",
      ),
    )
  }
  const matchesRound =
    assignment !== null &&
    assignment.id === iteration.assignment &&
    assignment.iteration === iteration.n &&
    iteration.n === task.iterations + 1
  if (!matchesRound) {
    const changed = assignment ? await staleInputs(ctx, task, assignment) : []
    const open = assignment?.iteration === task.iterations + 1 && changed.length === 0
    out.push(
      verr(
        iteration.line,
        "verification-assignment",
        changed.length > 0
          ? `This judgment has no matching current assignment; since it was handed out: ${changed.join("; ")}`
          : "This judgment has no matching current assignment",
        open && assignment
          ? `Record the round as \`### Iteration ${assignment.iteration}\` with \`**Assignment:** ${assignment.id}\` and leave Revision for QualityLayer. A block under another assignment belongs to a reviewer that was replaced; it is set aside, not read.`
          : "Run qualitylayer verify judge after checks pass; copy its Assignment field and leave Revision for QualityLayer",
      ),
    )
  }
  return out
}

export async function verificationErrors(
  ctx: Ctx,
  task: Task,
  iteration: Iteration,
  outline: Outline | null,
): Promise<ValidationError[]> {
  const original = await assignedPlan(ctx, task.runtimeDir, iteration.assignment)
  // A recheck of a points Plan carries the passes whose evidence is still in the task folder.
  const recheck = await recheckOf(
    ctx,
    task.runtimeDir,
    await roundAssignment(ctx, task.runtimeDir, iteration.assignment),
    (await readBuildRecord(ctx, task)).verification,
    iteration.n > task.iterations ? evidenceExists(ctx, task) : undefined,
  )
  const errors = verdictsComplete(original?.outline ?? outline ?? EMPTY_OUTLINE, iteration, {
    ...(await acceptanceBasis(ctx, task.dir)),
    ...(original?.acceptance ? { ids: original.acceptance } : {}),
    ...(recheck !== null ? { recheck } : {}),
  })
  const assignment = await readAssignment(ctx, task)
  errors.push(...(await assignmentMismatchErrors(ctx, task, iteration, assignment)))
  errors.push(...(await evidenceResolves(iteration, evidenceExists(ctx, task))))
  if (iteration.n > task.iterations)
    errors.push(...(await lateFindingErrors(ctx, task, iteration, assignment?.id)))
  return errors
}

/** Whether a cited file is in the task folder and holds something. */
export const evidenceExists = (ctx: Ctx, task: Task) => async (path: string) => {
  try {
    const file = join(task.dir, path)
    if (!(await ctx.fs.exists(file))) return false
    const bytes = ctx.fs.readBytes
      ? await ctx.fs.readBytes(file)
      : new TextEncoder().encode(await ctx.fs.readFile(file))
    return bytes.byteLength > 0
  } catch {
    return false
  }
}

/**
 * The files a round cites that the task folder no longer has: its own, and those of the earlier
 * passes a recheck of a points Plan carries, which it rests on as much as on its own.
 */
export async function lostEvidence(ctx: Ctx, task: Task, iteration: Iteration): Promise<string[]> {
  const exists = evidenceExists(ctx, task)
  const carried = await recheckOf(
    ctx,
    task.runtimeDir,
    await roundAssignment(ctx, task.runtimeDir, iteration.assignment),
    (await readBuildRecord(ctx, task)).verification,
  )
  const cited = [
    ...citedFiles(iteration),
    ...[...(carried?.carried.values() ?? [])].flatMap((step) => step.evidence),
  ]
  const lost: string[] = []
  for (const path of new Set(cited))
    if (!isEvidencePath(path) || !(await exists(path))) lost.push(path)
  return lost
}

/**
 * What a counted round cites and the task folder no longer has. The round was read when its files
 * were there and stays as it is, so this is a warning in `validate` and in `next`, never a block;
 * only the round being read is held to its files. The move is a fresh reviewer, not a repair.
 */
export async function lostEvidenceWarnings(
  ctx: Ctx,
  task: Task,
  iterations: Iteration[],
): Promise<ValidationError[]> {
  const warnings: ValidationError[] = []
  for (const iteration of iterations.filter((i) => i.n <= task.iterations)) {
    const lost = await lostEvidence(ctx, task, iteration)
    if (lost.length === 0) continue
    const shown = lost
      .slice(0, 3)
      .map((path) => `\`${path}\``)
      .join(", ")
    warnings.push(
      verr(
        iteration.line,
        "evidence-history",
        `Round ${iteration.n} cites ${shown}${lost.length > 3 ? ` and ${lost.length - 3} more` : ""}, no longer in the task folder. The round is counted and stays as written.`,
        "Nothing to restore. If a verdict that still stands rests on it, run `qualitylayer verify judge`: a fresh reviewer runs that point again.",
        "warning",
      ),
    )
  }
  return warnings
}
