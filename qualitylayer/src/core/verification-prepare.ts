// Judge admission and assignment preparation.

import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { type Ctx, err, memoryFailure, ok, type Result } from "../ctx.ts"
import { readBuildRecord } from "./docs/build-log.ts"
import type { Outline } from "./docs/outline.ts"
import { acceptanceBasis } from "./docs/rules/verify-rules.ts"
import { buildRevision } from "./gate/revision.ts"
import { secondCode } from "./git/second-code.ts"
import { clearOwnChanges, toolHooksSeen } from "./git/session-edits.ts"
import { releaseWaiting } from "./judge-environment.ts"
import { saveSnapshot } from "./moved.ts"
import { passRoles, refuseWhileOpen } from "./polish.ts"
import { selectedReviewCandidate } from "./review-candidate.ts"
import type { Task } from "./task/store.ts"
import { taskFlow } from "./task-flow.ts"
import { prepareJudgeAdmission } from "./verification-admission.ts"
import { looseOwn } from "./verification-loose.ts"
import {
  contextInputs,
  doneMeansRevision,
  readAssignment,
  requirementsRevision,
  verificationContextRevision,
} from "./verification-receipt.ts"
import {
  type Assignment,
  EMPTY_OUTLINE,
  type JudgeAdmission,
  receiptPath,
} from "./verification-types.ts"

export { prepareJudgeAdmission } from "./verification-admission.ts"

/** The helpers of the task's quality pass. */
const rolesOf = async (ctx: Ctx, task: Task) => passRoles((await taskFlow(ctx, task)).flow)

/** The current assignment was judged (its verdicts are in the log) but never read back. */
async function judgedUnread(ctx: Ctx, task: Task, assignment: Assignment): Promise<boolean> {
  if (assignment.result !== undefined) return false
  return (await readBuildRecord(ctx, task)).verification.some((i) => i.assignment === assignment.id)
}

/**
 * The assignment's round is counted (`n` up to the task's `iterations`) and ruled pass or fail in
 * the Verify record. The record is what counted it, so a receipt that lacks its result (a count that
 * left the runtime folder behind) still names the round a recheck follows.
 */
async function countedRound(ctx: Ctx, task: Task, assignment: Assignment): Promise<boolean> {
  if (assignment.result === "fail" || assignment.result === "pass") return true
  if (assignment.iteration > task.iterations) return false
  return (await readBuildRecord(ctx, task)).verification.some(
    (i) =>
      i.n === assignment.iteration &&
      i.result !== null &&
      (i.parts ?? [i]).some((part) => part.assignment === assignment.id),
  )
}

async function archiveEarlierAssignment(
  ctx: Ctx,
  task: Task,
  candidate: string,
  previous: Assignment | null,
) {
  const selected = await selectedReviewCandidate(ctx, task)
  if (selected?.id !== candidate) throw new Error("The selected review candidate changed.")
  if (!previous || !/^[A-Za-z0-9-]{1,128}$/.test(previous.id)) return
  const earlier = join(task.runtimeDir, "judgements", previous.id)
  const receipt = `${JSON.stringify(previous)}\n`
  if (!(await ctx.fs.exists(`${earlier}.json`)))
    await ctx.fs.atomicWrite(`${earlier}.json`, receipt, { mode: 0o600 })
  await ctx.fs.atomicWrite(`${earlier}.counted.json`, receipt, { mode: 0o600 })
}

/** The paths the Plan names that git ignores (generated files, local-only folders): never judged. */
async function ignoredPaths(ctx: Ctx, task: Task, outline: Outline): Promise<string[]> {
  const paths = [
    ...new Set(
      outline.slices.flatMap((slice) => [
        ...slice.tasks.flatMap((t) => t.files),
        ...slice.tree.map((f) => f.path),
      ]),
    ),
  ]
  if (paths.length === 0) return []
  const result = await ctx.git.run(task.repoRoot, ["check-ignore", "--", ...paths])
  if (result.code !== 0) return []
  return result.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && paths.includes(line))
}

type Asked = Pick<Assignment, "context" | "requirements" | "doneMeans">

/** Whether a judge was asked to prove the same: by Done means, or by what an earlier assignment kept. */
function asksTheSame(previous: Asked, now: Asked): boolean {
  if (previous.doneMeans !== undefined) return previous.doneMeans === now.doneMeans
  return previous.requirements !== undefined
    ? previous.requirements === now.requirements
    : previous.context === now.context
}

async function resolveAfter(
  ctx: Ctx,
  task: Task,
  previous: Assignment | null,
  now: Asked,
): Promise<Assignment["after"] | undefined> {
  if (previous === null || !asksTheSame(previous, now)) return undefined
  const judgedLast =
    previous.iteration === task.iterations && (await countedRound(ctx, task, previous))
  const unreadNext =
    previous.iteration === task.iterations + 1 && (await judgedUnread(ctx, task, previous))
  if ((judgedLast || unreadNext) && previous.head !== undefined)
    return {
      iteration: previous.iteration,
      head: previous.head,
      ...(previous.looseFiles ? { looseFiles: previous.looseFiles } : {}),
    }
  // Handed out again for the same round (its judge died or was replaced before it ruled).
  const samePending =
    previous.result === undefined &&
    previous.iteration === task.iterations + 1 &&
    previous.after !== undefined
  return samePending ? previous.after : undefined
}

async function buildAssignment(
  ctx: Ctx,
  task: Task,
  previous: Assignment | null,
  admission: JudgeAdmission,
): Promise<Assignment> {
  const context = await verificationContextRevision(ctx, task)
  const requirements = await requirementsRevision(ctx, task)
  const doneMeans = await doneMeansRevision(ctx, task)
  const flowed = await taskFlow(ctx, task)
  const outline = flowed.plan
  const ignored = outline !== null ? await ignoredPaths(ctx, task, outline) : []
  const after = admission.recovery
    ? undefined
    : await resolveAfter(ctx, task, previous, { context, requirements, doneMeans })
  const assignment: Assignment = {
    id: randomUUID(),
    revision: await buildRevision(ctx, task),
    context,
    requirements,
    doneMeans,
    inputs: await contextInputs(ctx, task),
    iteration: task.iterations + 1,
    ...(admission.head !== undefined ? { head: admission.head } : {}),
    ...(admission.source !== null
      ? { source: admission.source }
      : admission.note !== undefined
        ? { source: null }
        : {}),
    ...(admission.recovery ? { recovery: admission.recovery } : {}),
    ...(after ? { after } : {}),
  }
  if (ignored.length > 0) assignment.ignored = ignored
  if (flowed.flow.combinedReview === true && !admission.recovery) assignment.combined = true
  await ctx.fs.mkdir(task.runtimeDir)
  // This judge reads the code as it is now: what the task changed before it needs no record.
  if (!admission.recovery) await clearOwnChanges(ctx, task.runtimeDir, assignment.id)
  const loose = await looseOwn(ctx, task, assignment.combined === true)
  if (loose?.digest !== undefined) {
    assignment.loose = loose.digest
    assignment.looseFiles = loose.files
  }
  assignment.secondCode = await secondCode(ctx, task, assignment.combined === true)
  // Hook presence, not a surviving edit record: a session of the task ran both tool hooks.
  if (await toolHooksSeen(ctx, task.runtimeDir)) assignment.observed = true
  if (admission.note !== undefined) assignment.note = admission.note
  assignment.outline = outline ?? EMPTY_OUTLINE
  const basis = await acceptanceBasis(ctx, task.dir)
  assignment.acceptance = [...basis.ids]
  if (basis.texts !== undefined) assignment.stepTexts = basis.texts
  return assignment
}

export async function prepareVerification(
  ctx: Ctx,
  task: Task,
  admitted?: JudgeAdmission,
): Promise<Result<Assignment>> {
  const release = await releaseWaiting(ctx, task)
  if (release !== null)
    return err({ code: "bad_args", message: `${release.instructions} Run ${release.then_do}.` })
  const waiting = await refuseWhileOpen(ctx, task, await rolesOf(ctx, task), "The judge")
  if (waiting !== null) return waiting
  try {
    const previous = await readAssignment(ctx, task)
    const admission = admitted ?? (await prepareJudgeAdmission(ctx, task))
    const assignment = await buildAssignment(ctx, task, previous, admission)
    await ctx.fs.mkdir(join(task.runtimeDir, "judgements"))
    if (admission.recovery) await archiveEarlierAssignment(ctx, task, admission.recovery, previous)
    await ctx.fs.atomicWrite(
      join(task.runtimeDir, "judgements", `${assignment.id}.json`),
      `${JSON.stringify(assignment)}\n`,
    )
    await ctx.fs.atomicWrite(receiptPath(task), `${JSON.stringify(assignment)}\n`)
    await saveSnapshot(ctx, task, `verify-${assignment.id}`)
    return ok(assignment)
  } catch (cause) {
    return err(
      memoryFailure(cause) ?? {
        code: "bad_args",
        message: cause instanceof Error ? cause.message : String(cause),
      },
    )
  }
}
